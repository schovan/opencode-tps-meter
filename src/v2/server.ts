/**
 * OpenCode v2 server plugin entry.
 *
 * The TUI renders in a separate process. The server reads llama.cpp decode timings
 * from the provider response and sends the numeric samples to the TUI as RPC events.
 *
 * The v1 `toastFallback` option has no effect here.
 *
 * @module v2/server
 */

import { defaultConfig, loadConfigSync } from "../config.js";
import type { Config } from "../types.js";
import { createMeter, type V2Meter, type V2Snapshot } from "./meter.js";
import { isLlamaProvider, llamaTimingRpc, observeLlamaTimings, requestLlamaTimings } from "./llamaTiming.js";
import type {
  V2Cleanup,
  V2HttpHookInput,
  V2PluginDefinition,
  V2ServerContext,
  V2UnknownEvent,
} from "./types.js";

/** Snapshots tracked by the most recent server setup, for embedders and tests. */
let activeMeter: V2Meter | null = null;

/**
 * Wire-level latency per session.
 *
 * This is strictly below what the TUI can see. `session.text.delta` timing includes the
 * provider's queueing plus OpenCode's own streaming pipeline; the HTTP hooks measure the
 * request-dispatch to response-headers gap directly, which is the true network + queue
 * cost. v1 had no equivalent hook.
 */
export interface WireTiming {
  /** Milliseconds from provider request dispatch to response headers. */
  ttfbMs: number;
  /** Requests measured this session. */
  samples: number;
  providerID?: string;
}

const wireTimings = new Map<string, WireTiming>();

/** Current per-session readings, or an empty map when the plugin is not running. */
export function getSnapshots(): ReadonlyMap<string, V2Snapshot> {
  return activeMeter?.getSnapshots() ?? new Map<string, V2Snapshot>();
}

/** Request-to-headers timings observed by the server and exposed to embedders. */
export function getWireTimings(): ReadonlyMap<string, WireTiming> {
  return wireTimings;
}

function loadServerConfig(options?: Readonly<Record<string, unknown>>): Config {
  try {
    return loadConfigSync(options as Partial<Config> | undefined);
  } catch {
    return defaultConfig;
  }
}

/**
 * v2 server setup. Returns a cleanup function; v2 calls it on disable, reload, and shutdown.
 */
export function setupServer(ctx: V2ServerContext): V2Cleanup | void {
  const config = loadServerConfig(ctx.options);
  if (!config.enabled) {
    return;
  }

  const meter = createMeter(config);
  activeMeter = meter;

  // v2 delivers events as an async iterable rather than v1's callback hook, so the
  // stream is drained on its own task and stopped via AbortSignal on cleanup.
  const controller = new AbortController();

  void (async () => {
    try {
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
        if (controller.signal.aborted) {
          break;
        }
        meter.handleEvent(event as V2UnknownEvent);
      }
    } catch {
      // Stream ended or was aborted during shutdown; nothing to recover.
    }
  })();

  const dispatchedAt = new Map<string, number>();
  const llamaRequests = new WeakMap<Request, number>();
  const rpc = ctx.rpc;
  const llamaTiming = ctx.session?.hook && rpc
    ? Promise.resolve().then(() => rpc.register(llamaTimingRpc, {})).catch(() => undefined)
    : undefined;

  if (ctx.session?.hook) {
    try {
      ctx.session.hook("http.request", async (input: V2HttpHookInput) => {
        const sessionID = input?.sessionID;
        if (typeof sessionID === "string" && sessionID.length > 0) {
          dispatchedAt.set(sessionID, Date.now());
        }
        const request = input.request;
        if (!llamaTiming || !sessionID || !request || input.kind !== "primary" ||
            !isLlamaProvider(input.model?.providerID) || request.method !== "POST" ||
            !new URL(request.url).pathname.endsWith("/chat/completions")) return;
        try {
          if (!await llamaTiming) return;
          const startedAt = Date.now();
          input.request = await requestLlamaTimings(request);
          llamaRequests.set(input.request, startedAt);
        } catch {
          // Keep the original request when the provider uses an incompatible payload.
        }
      });

      ctx.session.hook("http.response", async (input: V2HttpHookInput) => {
        const sessionID = input?.sessionID;
        if (typeof sessionID !== "string" || sessionID.length === 0) {
          return;
        }
        const requestStartedAt = input.request && llamaRequests.get(input.request);
        if (requestStartedAt !== undefined && input.response) {
          const publisher = await llamaTiming;
          if (publisher && !controller.signal.aborted) {
            input.response = observeLlamaTimings(
              input.response, sessionID, requestStartedAt, config.updateIntervalMs,
              async (sample) => {
                if (!controller.signal.aborted) await publisher.events.emit("llamaTiming", sample);
              }
            );
          }
        }
        const started = dispatchedAt.get(sessionID);
        if (started === undefined) {
          return;
        }
        dispatchedAt.delete(sessionID);

        const elapsed = Date.now() - started;
        if (elapsed < 0) {
          return;
        }
        const existing = wireTimings.get(sessionID);
        if (!existing) {
          wireTimings.set(sessionID, {
            ttfbMs: elapsed,
            samples: 1,
            providerID: input.model?.providerID ?? input.providerID,
          });
          return;
        }
        wireTimings.set(sessionID, {
          ttfbMs: (existing.ttfbMs * existing.samples + elapsed) / (existing.samples + 1),
          samples: existing.samples + 1,
          providerID: input.model?.providerID ?? input.providerID ?? existing.providerID,
        });
      });
    } catch {
      // The hook API is beta; a signature change must not take the whole plugin down.
    }
  }

  return () => {
    controller.abort();
    meter.dispose();
    dispatchedAt.clear();
    wireTimings.clear();
    if (activeMeter === meter) {
      activeMeter = null;
    }
  };
}

/**
 * v2 server plugin definition. Structurally what `Plugin.define` from `@opencode-ai/plugin` returns.
 *
 * NOTE: do NOT add a `tui: true` field here. The v1-style loader validates plugin modules with
 * v1-era shape rules (`readV1Plugin` in packages/opencode/src/plugin/shared.ts): a `tui`
 * key, when present, must be a FUNCTION, and anything else throws
 * `Plugin <spec> has invalid tui export` — which silently kills the whole plugin load.
 * For registry (npm) packages the host discovers the TUI half through `package.json`
 * `exports["./tui"]`, never through a boolean flag on the server module. (For local `file://`
 * directories the loader ignores `exports` entirely and resolves `<dir>/tui.*` by file path —
 * see AGENTS.md constraint 7 — so the flag would be dead weight there too.)
 */
export const v2ServerPlugin: V2PluginDefinition<V2ServerContext> = {
  id: "opencode-tps-meter",
  setup: setupServer,
};

export default v2ServerPlugin;
