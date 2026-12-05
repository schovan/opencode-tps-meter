/**
 * Token throughput tracking, shared by v1 and v2.
 *
 * Attribute each observed token-count change to the interval between delivered chunks.
 * Hosts batch output before publishing it, so the rate uses these observed intervals.
 *
 * The opening chunk of a stream is the special case: it was generated over an interval the
 * meter never saw (from request start, through any prefill, to its arrival). It counts toward
 * the token total but never toward a rate.
 *
 * All maths uses the timestamps the caller records with, so one tracker never mixes clocks:
 * v2 passes host event times, v1 passes local time.
 */

import type { TPSTrackerOptions, BufferEntry, TPSTracker } from "./types.js";
import {
  MAX_BUFFER_SIZE,
  DEFAULT_ROLLING_WINDOW_MS,
  MIN_RATE_SPAN_MS,
} from "./constants.js";

/** Provider usage is a final total. Throughput follows the locally observed stream. */
export function settledTokenReading(
  tracker: TPSTracker | undefined,
  providerTokens: number,
  stepDurationMs: number
) {
  const localTokens = tracker?.getTotalTokens() ?? 0;
  const totalTokens = providerTokens > 0 ? providerTokens : localTokens;
  const streaming = tracker?.isRateReady() === true ? tracker : undefined;
  const elapsedMs = streaming?.getElapsedMs() ?? stepDurationMs;
  const providerStepRate = !streaming && localTokens === 0 && providerTokens > 0 && elapsedMs > 0;
  const avgTps = streaming?.getAverageTPS() ??
    (elapsedMs > 0 ? (localTokens || providerTokens) / (elapsedMs / 1000) : 0);
  return { totalTokens, avgTps, elapsedMs, providerStepRate, providerReported: providerTokens > 0 };
}

export function createTracker(options: TPSTrackerOptions = {}): TPSTracker {
  const sessionId: string | undefined = options.sessionId;
  const windowMs =
    typeof options.rollingWindowMs === "number" && options.rollingWindowMs > 0
      ? options.rollingWindowMs
      : DEFAULT_ROLLING_WINDOW_MS;

  /** Rated chunks still relevant to the rolling window, oldest first. */
  let entries: BufferEntry[] = [];
  /** Every token recorded, including the unrated opening chunk. */
  let totalTokens = 0;
  /** Tokens with a known generation interval: the numerator of every rate. */
  let ratedTokens = 0;
  /** Start of the measurable generation window, or null before the first chunk. */
  let origin: number | null = null;
  /** Arrival time of the latest chunk. */
  let lastAt: number | null = null;

  function prune(): void {
    if (lastAt === null) {
      return;
    }
    const cutoff = lastAt - windowMs;
    let drop = 0;
    while (drop < entries.length && entries[drop].at <= cutoff) {
      drop++;
    }
    if (drop > 0) {
      entries.splice(0, drop);
    }
    // Merge rather than drop when the cap is hit: dropping would silently undercount the
    // window, while merging two adjacent chunks only coarsens where its edge falls.
    while (entries.length > MAX_BUFFER_SIZE) {
      const [a, b] = entries;
      entries.splice(0, 2, { from: Math.min(a.from, b.from), at: b.at, count: a.count + b.count });
    }
  }

  /** Tokens per second over the window ending at `now`, or null while unmeasurable. */
  function rateAt(now: number): number | null {
    if (origin === null) {
      return null;
    }
    const start = Math.max(now - windowMs, origin);
    const spanMs = now - start;
    if (spanMs < MIN_RATE_SPAN_MS) {
      return null;
    }
    let tokens = 0;
    for (const entry of entries) {
      if (entry.at <= start || entry.from >= now) {
        continue;
      }
      // Count only the part of the chunk's generation interval inside the window.
      const length = entry.at - entry.from;
      const overlap = Math.min(entry.at, now) - Math.max(entry.from, start);
      tokens += length > 0 ? (entry.count * overlap) / length : entry.count;
    }
    return Math.max(0, tokens) / (spanMs / 1000);
  }

  return {
    recordTokens(count: number, timestamp?: number): void {
      if (!Number.isFinite(count)) {
        return;
      }
      // Never let a late-stamped event run the clock backwards.
      const at = Math.max(timestamp ?? Date.now(), lastAt ?? -Infinity);
      totalTokens += count;

      // Opening chunk, or one delivered in the same instant (v1 stamps a whole batch with one
      // local time): generated over an interval we never saw. Total only.
      if (lastAt === null || at === origin) {
        origin = at;
        lastAt = at;
        return;
      }

      entries.push({ from: lastAt, at, count });
      lastAt = at;
      ratedTokens += count;
      prune();
    },

    getInstantTPS(now?: number): number {
      return lastAt === null ? 0 : (rateAt(now ?? lastAt) ?? 0);
    },

    getSmoothedTPS(): number {
      return lastAt === null ? 0 : (rateAt(lastAt) ?? 0);
    },

    getAverageTPS(): number {
      if (origin === null || lastAt === null) {
        return 0;
      }
      const spanMs = lastAt - origin;
      return spanMs >= MIN_RATE_SPAN_MS ? Math.max(0, ratedTokens) / (spanMs / 1000) : 0;
    },

    isRateReady(): boolean {
      return lastAt !== null && rateAt(lastAt) !== null;
    },

    getTotalTokens(): number {
      return totalTokens;
    },

    getElapsedMs(): number {
      return origin === null || lastAt === null ? 0 : lastAt - origin;
    },

    getSessionId(): string | undefined {
      return sessionId;
    },

    reset(): void {
      entries = [];
      totalTokens = 0;
      ratedTokens = 0;
      origin = null;
      lastAt = null;
    },

    getBufferSize(): number {
      return entries.length;
    },

    getMaxBufferSize(): number {
      return MAX_BUFFER_SIZE;
    },

    getWindowMs(): number {
      return windowMs;
    },
  };
}
