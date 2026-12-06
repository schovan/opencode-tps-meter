import { describe, expect, it } from "bun:test";
import { loadConfigSync } from "../config.js";
import { formatMeterText } from "../format.js";
import { resolveModelTokenizer } from "../modelTokenizer.js";
import { createPartCounter, createStreamCounter } from "../streamCounter.js";
import { createMeter } from "../v2/meter.js";
import { createLedger } from "../v2/ledger.js";

const openAI = resolveModelTokenizer("openai", "gpt-5.4")!;
const legacy = resolveModelTokenizer("openai", "gpt-4")!;
const proxy = resolveModelTokenizer("opencode", "big-pickle")!;
const claudeProxy = resolveModelTokenizer("opencode", "nemotron-3-ultra-free")!;
const localQwen = { providerID: "llama-cpp", id: "Qwen4-35B-A3B-UD-IQ4_XS" };

describe("model tokenization", () => {
  it("matches the OpenAI cookbook token counts for English, Japanese, and arithmetic", () => {
    const fixtures = [
      ["antidisestablishmentarianism", 6, 6],
      ["お誕生日おめでとう", 8, 9],
      ["2 + 2 = 4", 7, 7],
    ] as const;
    for (const [text, o200k, cl100k] of fixtures) {
      expect(openAI.count(text)).toBe(o200k);
      expect(legacy.count(text)).toBe(cl100k);
    }
    expect(openAI.count("<|endoftext|>")).toBe(7);
  });

  it("prefers native encodings and registry proxies before the general fallback", () => {
    expect(resolveModelTokenizer("openrouter", "openai/gpt-5.4")?.status).toBe("model");
    expect(resolveModelTokenizer("opencode-go", "gpt-5.4")?.encoding).toBe("o200k_base");
    expect(resolveModelTokenizer("openai-chatgpt", "gpt-5.3-codex")?.status).toBe("model");
    expect(resolveModelTokenizer("github-copilot", "gpt-4o")?.encoding).toBe("o200k_base");
    expect(proxy.status).toBe("proxy");
    expect(proxy.encoding).toBe("p50k_base");
    expect(claudeProxy.status).toBe("proxy");
    expect(claudeProxy.encoding).toBe("claude");
    for (const [provider, model] of [
      ["openai", "gpt-oss-120b"], ["anthropic", "claude-sonnet-4-6"],
      ["google", "gemini-3.1-pro"], ["custom-provider", "gpt-5.4"],
      ["opencode", "unknown"], ["openai", "constructor"],
      [localQwen.providerID, localQwen.id], [undefined, undefined],
    ]) {
      const fallback = resolveModelTokenizer(provider, model);
      expect(fallback?.status).toBe("proxy");
      expect(fallback?.encoding).toBe("o200k_base");
    }
  });

  it("matches one-shot counting at every UTF-16 cut across all four encodings", () => {
    const inputs = [
      "I can't finish this printf('hello world');\r\nNext step.\n\n  Verify ✅ <|endoftext|>",
      "résumé 😀想一想，再试一次。お誕生日おめでとう。e\u0301\t\nΣ tokens: 12345.",
      " code  \t\n  {\"name\": \"α\", \"value\": [2, 4]}\nLine /\r\nNext",
    ];
    for (const tokenizer of [openAI, legacy, proxy, claudeProxy]) {
      for (const input of inputs) {
        for (let split = 0; split <= input.length; split++) {
          const counter = createStreamCounter(tokenizer);
          const first = counter.add(input.slice(0, split));
          expect(first).toBe(tokenizer.count(input.slice(0, split)));
          expect(first + counter.add(input.slice(split))).toBe(tokenizer.count(input));
        }
        const counter = createStreamCounter(tokenizer);
        let prefix = "";
        for (let index = 0; index < input.length; index++) {
          prefix += input[index];
          counter.add(input[index]);
          expect(counter.total()).toBe(tokenizer.count(prefix));
        }
      }
    }
  });

  it("retains a signed boundary correction and deduplicates full part updates", () => {
    const counter = createPartCounter(openAI);
    expect(counter.add("  ")).toBe(1);
    expect(counter.add(" ")).toBe(0);
    expect(counter.update("   ")).toBeUndefined();
    expect(counter.update(" hello world")).toBe(1);
    expect(counter.update(" hello")).toBe(-1);

    const merge = createStreamCounter(openAI);
    expect(merge.add("abcdefg")).toBe(2);
    expect(merge.add("h")).toBe(-1);
    expect(merge.total()).toBe(1);
  });

  it("tokenizes a long reasoning stream with bounded tokenizer input and linear work", () => {
    let processed = 0;
    let longest = 0;
    const counter = createStreamCounter({
      ...openAI,
      count(text) {
        processed += text.length;
        longest = Math.max(longest, text.length);
        return openAI.count(text);
      },
    });
    const chunks = [
      "I should recom", "pute this result. The first step is to check the file.\n",
      "Then inspect 日本語 and the output before proceeding.\n",
    ];
    const repeats = 20_000;
    const length = chunks.join("").length * repeats;
    for (let index = 0; index < repeats; index++) {
      for (const chunk of chunks) counter.add(chunk);
    }
    expect(counter.total()).toBe(openAI.count(chunks.join("").repeat(repeats)));
    expect(processed).toBeLessThan(length * 2);
    expect(longest).toBeLessThan(128);
  });
});

describe("OpenCode 2 tokenized streams", () => {
  const config = loadConfigSync({
    initialDisplayDelayMs: 0, updateIntervalMs: 10,
    showInstant: true, showAverage: true, showTotalTokens: true, showElapsed: false, showCacheHit: false,
  });
  const sessionID = "s";
  const assistantMessageID = "m";
  const ids = { sessionID, assistantMessageID };
  const emit = (
    meter: ReturnType<typeof createMeter>, type: string, created: number, data = {}
  ) => meter.handleEvent({ type, created, data: { ...ids, ...data } });

  it("publishes during reasoning, then continues with a separate text stream", async () => {
    const meter = createMeter(config);
    try {
      const now = Date.now();
      emit(meter, "session.step.started", now, { model: { providerID: "openai", id: "gpt-5.4" } });
      emit(meter, "session.reasoning.delta", now + 100, { ordinal: 0, delta: "abcdefg" });
      emit(meter, "session.reasoning.delta", now + 200, { ordinal: 0, delta: "h next step" });
      let reading = meter.getSnapshots().get(sessionID)!;
      expect(reading.active).toBe(true);
      expect(reading.totalTokens).toBe(3);
      expect(reading.instantTps).toBe(10);

      emit(meter, "session.reasoning.ended", now + 250, { ordinal: 0, text: "abcdefgh next step" });
      emit(meter, "session.text.delta", now + 300, { ordinal: 0, delta: "Hello" });
      emit(meter, "session.text.delta", now + 400, { ordinal: 0, delta: " world" });
      await Bun.sleep(25);
      reading = meter.getSnapshots().get(sessionID)!;
      expect(reading.totalTokens).toBe(5);
      expect(reading.avgTps).toBe(10);

      emit(meter, "session.step.ended", now + 500, {
        finish: "stop", tokens: { output: 4, reasoning: 4 },
      });
      const settled = meter.getSnapshots().get(sessionID)!;
      expect(settled.avgTps).toBe(reading.avgTps);
      expect(settled.totalTokens).toBe(8);
      expect(settled.providerReported).toBe(true);
      expect(settled.providerStepRate).toBe(false);
    } finally {
      meter.dispose();
    }
  });

  it("rolls up the measured rate separately from provider token usage", () => {
    const ledger = createLedger();
    ledger.record({ modelKey: "openai/gpt-5.4", tokens: 100, rateTokens: 10, generationMs: 200, cost: 0, ttftMs: 0 });
    ledger.record({ modelKey: "openai/gpt-5.4", tokens: 200, rateTokens: 20, generationMs: 300, cost: 0, ttftMs: 0 });
    expect(ledger.read().models["openai/gpt-5.4"].tokens).toBe(300);
    expect(ledger.meanTps("openai/gpt-5.4")).toBe(60);
  });

  it("switches between a registry proxy, the local Qwen fallback, and a native encoder", async () => {
    const meter = createMeter(config);
    try {
      const now = Date.now();
      emit(meter, "session.step.started", now, { model: { providerID: "opencode", id: "big-pickle" } });
      emit(meter, "session.reasoning.delta", now + 100, { ordinal: 0, delta: "お誕生日" });
      emit(meter, "session.reasoning.delta", now + 200, { ordinal: 0, delta: "おめでとう" });
      const approx = meter.getSnapshots().get(sessionID)!;
      expect(approx.totalTokens).toBe(14);
      expect(approx.tokenizerStatus).toBe("proxy");
      emit(meter, "session.step.ended", now + 300, { finish: "stop", tokens: { output: 20 } });

      emit(meter, "session.step.started", now + 400, { model: localQwen });
      emit(meter, "session.reasoning.delta", now + 500, { ordinal: 0, delta: "abcdefg" });
      emit(meter, "session.reasoning.delta", now + 600, { ordinal: 0, delta: "h next step" });
      const reasoning = meter.getSnapshots().get(sessionID)!;
      expect(reasoning.tokenizerStatus).toBe("proxy");
      expect(reasoning.totalTokens).toBe(3);
      expect(formatMeterText(reasoning, config)).toBe("10.0 TPS · avg 10.0 · 3 tok · tokenizer o200k_base");

      emit(meter, "session.reasoning.ended", now + 650, { ordinal: 0, text: "abcdefgh next step" });
      emit(meter, "session.text.delta", now + 700, { ordinal: 0, delta: "Hello" });
      emit(meter, "session.text.delta", now + 800, { ordinal: 0, delta: " world" });
      await Bun.sleep(25);
      const answer = meter.getSnapshots().get(sessionID)!;
      expect(answer.totalTokens).toBe(5);
      expect(formatMeterText(answer, config)).toBe("10.0 TPS · avg 10.0 · 5 tok · tokenizer o200k_base");

      emit(meter, "session.step.ended", now + 900, { finish: "stop", tokens: { output: 3, reasoning: 3 } });
      const reported = meter.getSnapshots().get(sessionID)!;
      expect(reported.totalTokens).toBe(6);
      expect(reported.avgTps).toBe(answer.avgTps);
      expect(reported.providerStepRate).toBe(false);
      expect(formatMeterText(reported, config)).toBe("10.0 TPS · avg 10.0 · 6 tok · tokenizer o200k_base");

      emit(meter, "session.step.started", now + 1000, { model: { providerID: "openai", id: "gpt-4" } });
      emit(meter, "session.text.delta", now + 1100, { ordinal: 0, delta: "お誕生日" });
      emit(meter, "session.text.delta", now + 1200, { ordinal: 0, delta: "おめでとう" });
      expect(meter.getSnapshots().get(sessionID)?.tokenizerStatus).toBe("model");
      expect(meter.getSnapshots().get(sessionID)?.totalTokens).toBe(9);
    } finally {
      meter.dispose();
    }
  });
});
