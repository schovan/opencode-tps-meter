import { describe, expect, it } from "bun:test";
import { loadConfigSync } from "../config.js";
import { formatMeterText } from "../format.js";
import {
  LLAMA_TIMING_EVENT, llamaTimingRpc, observeLlamaTimings, requestLlamaTimings, type LlamaTiming,
} from "../v2/llamaTiming.js";
import { createMeter } from "../v2/meter.js";
import { setupServer } from "../v2/server.js";
import type { V2HttpHookInput } from "../v2/types.js";

const model = { providerID: "llama-cpp", id: "Qwen4-35B-A3B-UD-IQ4_XS" };

function timingFrame(tokens: number, decodeMs: number, final = false) {
  return `data: ${JSON.stringify({
    choices: [{ finish_reason: final ? "stop" : null }],
    timings: { predicted_n: tokens, predicted_ms: decodeMs },
  })}\r\n\r\n`;
}

function responseFrom(chunks: string[]) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}

describe("llama.cpp native TPS", () => {
  it("requests streaming timings without changing the model or original request", async () => {
    const body = { model: model.id, stream: true, messages: [{ role: "user", content: "Hi" }] };
    const original = new Request("http://127.0.0.1:9931/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", "content-length": String(JSON.stringify(body).length) },
    });
    const updated = await requestLlamaTimings(original);
    expect(await updated.json()).toEqual({ ...body, timings_per_token: true });
    expect(updated.headers.get("content-length")).toBeNull();
    expect(await original.json()).toEqual(body);
  });

  it("extracts cumulative timing from split SSE frames and passes through the original response", async () => {
    const first = timingFrame(20, 400);
    const last = timingFrame(75, 1500, true);
    const textFrame = 'data: {"choices":[{"delta":{"reasoning_content":"thinking","content":"answer"}}]}\n\n';
    const frames = [first.slice(0, 29), first.slice(29) + textFrame, timingFrame(40, 850), last, "data: [DONE]\n\n"];
    const samples: LlamaTiming[] = [];
    const output = observeLlamaTimings(responseFrom(frames), "s", 100, 1000, async (sample) => {
      samples.push(sample);
    });
    expect(await output.text()).toBe(frames.join(""));
    expect(samples).toEqual([
      { sessionID: "s", requestStartedAt: 100, tokens: 20, decodeMs: 400, finished: false },
      { sessionID: "s", requestStartedAt: 100, tokens: 75, decodeMs: 1500, finished: true },
    ]);
  });

  it("connects timing hooks only for the primary llama.cpp chat request", async () => {
    const callbacks = new Map<string, (input: V2HttpHookInput) => void | Promise<void>>();
    const published: LlamaTiming[] = [];
    const dispose = setupServer({
      event: { async *subscribe() { } },
      session: { hook: (name, callback) => callbacks.set(name, callback) },
      rpc: {
        async register(definition) {
          expect(definition).toBe(llamaTimingRpc);
          return { events: { async emit(_name, sample) { published.push(sample); } } };
        },
      },
    });
    try {
      const input: V2HttpHookInput = {
        sessionID: "s",
        kind: "title",
        model,
        request: new Request("http://127.0.0.1:9931/v1/chat/completions", {
          method: "POST", body: JSON.stringify({ model: model.id, stream: true }),
        }),
      };
      const original = input.request;
      await callbacks.get("http.request")!(input);
      expect(input.request).toBe(original);

      input.response = responseFrom([timingFrame(75, 1500, true)]);
      await callbacks.get("http.response")!(input);
      await input.response.text();
      expect(published).toHaveLength(0);

      const primary = { ...input, kind: "primary" };
      await callbacks.get("http.request")!(primary);
      expect(primary.request).not.toBe(original);
      expect((await primary.request!.clone().json()).timings_per_token).toBe(true);
      primary.response = responseFrom([timingFrame(75, 1500, true)]);
      await callbacks.get("http.response")!(primary);
      await primary.response.text();
      expect(published).toHaveLength(1);
      expect(published[0]?.tokens).toBe(75);
    } finally {
      await dispose?.();
    }
  });

  it("uses native counts and rates for reasoning, answer, and final readings without adding client estimates", async () => {
    const config = loadConfigSync({
      initialDisplayDelayMs: 0, updateIntervalMs: 10, rollingWindowMs: 1000, minVisibleTPS: 0,
    });
    const meter = createMeter(config);
    const now = Date.now() - 3000;
    const ids = { sessionID: "s", assistantMessageID: "m", ordinal: 0 };
    const emit = (type: string, offset: number, data: Record<string, unknown> = {}) =>
      meter.handleEvent({ type, created: now + offset, data: { ...ids, ...data } });
    const timing = (offset: number, tokens: number, decodeMs: number, finished = false, started = 10) =>
      emit(LLAMA_TIMING_EVENT, offset, { requestStartedAt: now + started, tokens, decodeMs, finished });
    try {
      timing(420, 20, 400);
      emit("session.step.started", 100, { model, started: now });
      emit("session.reasoning.delta", 421, { delta: " think".repeat(90) });
      const reasoning = meter.getSnapshots().get("s");
      expect(reasoning?.nativeTiming).toBe(true);
      expect(reasoning?.tokenizer).toBe("llama.cpp");
      expect(reasoning?.totalTokens).toBe(20);
      expect(reasoning?.instantTps).toBe(50);

      emit("session.text.delta", 900, { delta: " essay".repeat(200) });
      timing(1420, 60, 1400);
      await Bun.sleep(30);
      const answer = meter.getSnapshots().get("s");
      expect(answer?.totalTokens).toBe(60);
      expect(answer?.instantTps).toBeCloseTo(40);
      expect(answer?.avgTps).toBeCloseTo(60 / 1.4);

      timing(2020, 80, 2000, true);
      emit("session.step.ended", 2030, {
        finish: "stop", tokens: { output: 160, reasoning: 0, input: 90, cache: { read: 910 } },
      });
      const settled = meter.getSnapshots().get("s");
      expect(settled?.active).toBe(false);
      expect(settled?.totalTokens).toBe(80);
      expect(settled?.avgTps).toBe(40);
      expect(settled?.elapsedMs).toBe(2000);
      expect(settled?.cacheReadTokens).toBe(910);
      expect(formatMeterText(settled!, config)).toBe("40.0 TPS · avg 40.0 · 80 tok · tokenizer llama.cpp");

      emit("session.step.started", 2200, { model, started: now + 2100 });
      timing(2220, 999, 3000, true); // late sample from the previous request
      emit("session.text.delta", 2250, { delta: " one" });
      emit("session.text.delta", 2350, { delta: " two" });
      expect(meter.getSnapshots().get("s")?.nativeTiming).toBe(false);
      expect(meter.getSnapshots().get("s")?.totalTokens).toBe(2);
      expect(meter.getSnapshots().get("s")?.tokenizer).toBe("o200k_base");
    } finally {
      meter.dispose();
    }
  });
});
