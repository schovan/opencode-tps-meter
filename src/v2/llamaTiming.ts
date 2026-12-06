import { MIN_RATE_SPAN_MS } from "../constants.js";

export const LLAMA_TIMING_EVENT = "rpc.opencode-tps-meter.llamaTiming";

export type LlamaTiming = {
  sessionID: string;
  requestStartedAt: number;
  tokens: number;
  decodeMs: number;
  finished: boolean;
};

// OpenCode's portable RPC definitions accept JSON Schema without an SDK dependency.
export const llamaTimingRpc = {
  id: "opencode-tps-meter",
  methods: {},
  events: {
    llamaTiming: {
      schema: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          requestStartedAt: { type: "number" },
          tokens: { type: "integer" },
          decodeMs: { type: "number" },
          finished: { type: "boolean" },
        },
        required: ["sessionID", "requestStartedAt", "tokens", "decodeMs", "finished"],
      },
    },
  },
} as const;

export function isLlamaProvider(providerID: unknown): boolean {
  return providerID === "llama-cpp" || providerID === "llamacpp";
}

export function isLlamaTiming(value: Partial<LlamaTiming>): value is LlamaTiming {
  return typeof value.sessionID === "string" && value.sessionID.length > 0 &&
    typeof value.requestStartedAt === "number" && Number.isFinite(value.requestStartedAt) &&
    typeof value.tokens === "number" && Number.isSafeInteger(value.tokens) && value.tokens > 0 &&
    typeof value.decodeMs === "number" && Number.isFinite(value.decodeMs) && value.decodeMs > 0 &&
    typeof value.finished === "boolean";
}

export async function requestLlamaTimings(request: Request): Promise<Request> {
  const payload = await request.clone().json();
  if (payload?.stream !== true || payload.timings_per_token === true) return request;
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  return new Request(request, {
    headers,
    body: JSON.stringify({ ...payload, timings_per_token: true }),
  });
}

/** Read llama.cpp's timing frames without changing or retaining the completion text. */
export function observeLlamaTimings(
  response: Response,
  sessionID: string,
  requestStartedAt: number,
  intervalMs: number,
  emit: (sample: LlamaTiming) => Promise<void>
): Response {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    return response;
  }

  const decoder = new TextDecoder();
  const maxBufferedChars = 256 * 1024;
  let pending = "";
  let lastSentAt = 0;
  let latest: LlamaTiming | undefined;
  let discardPartialLine = false;

  async function send(sample: LlamaTiming): Promise<void> {
    lastSentAt = Date.now();
    // A disconnected or older TUI never interferes with completion delivery.
    try {
      await emit(sample);
    } catch {
      // The OpenCode event connection can close while inference is finishing.
    }
  }

  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
      pending = lines.pop() ?? "";
      if (discardPartialLine && lines.length) {
        lines.shift();
        discardPartialLine = false;
      }
      if (pending.length > maxBufferedChars) {
        pending = "";
        discardPartialLine = true;
      }

      for (const line of lines) {
        if (!line.startsWith("data:") || line.length > maxBufferedChars) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]" && latest && !latest.finished) {
          await send(latest);
          continue;
        }
        let frame;
        try {
          frame = JSON.parse(data);
        } catch {
          continue;
        }
        const sample = {
          sessionID,
          requestStartedAt,
          tokens: frame?.timings?.predicted_n,
          decodeMs: frame?.timings?.predicted_ms,
          finished: !!frame?.usage || (Array.isArray(frame?.choices) &&
            frame.choices.some((choice: { finish_reason?: unknown } | null) => !!choice?.finish_reason)),
        };
        if (!isLlamaTiming(sample) || (latest && sample.tokens < latest.tokens)) continue;
        latest = sample;
        if (sample.finished || (sample.decodeMs >= MIN_RATE_SPAN_MS && Date.now() - lastSentAt >= intervalMs)) {
          await send(sample);
        }
      }
      controller.enqueue(chunk);
    },
  }));

  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}
