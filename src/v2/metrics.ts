/**
 * Tier-2 metrics for OpenCode v2: turn timing and model attribution.
 *
 * All of this is impossible on v1, for two structural reasons:
 *
 * - v1 events carry no timestamps at all, so tool execution could not be separated from
 *   model generation and time-to-first-token could not be measured.
 * - v1's StepStartPart carries neither the model nor the agent, so throughput could not be
 *   attributed. v2's session.step.started carries both.
 *
 * @module v2/metrics
 */

import type { V2ModelRef } from "./types.js";

export interface TurnMetrics {
  /** Milliseconds from turn start to the first streamed token. 0 when unknown. */
  ttftMs: number;
  /** Milliseconds spent inside tool execution during this turn. */
  toolMs: number;
  /** True when the turn was aborted; its numbers should not be trusted. */
  interrupted: boolean;
}

export interface ModelAttribution {
  /** `providerID/modelID[#variant]`, or "default" before any step.started is seen. */
  key: string;
  model?: V2ModelRef;
  agent?: string;
}

interface SessionMetrics {
  turnStartedAt: number | null;
  firstTokenAt: number | null;
  toolMs: number;
  interrupted: boolean;
  /** Tool callID -> host timestamp when execution began. */
  runningTools: Map<string, number>;
  attribution: ModelAttribution;
}

export interface V2Metrics {
  onExecutionStarted(sessionID: string, at: number): void;
  onExecutionSettled(sessionID: string, interrupted: boolean): void;
  onStepStarted(sessionID: string, model: V2ModelRef | undefined, agent: string | undefined): void;
  onToolCalled(sessionID: string, callID: string, at: number): void;
  onToolSettled(sessionID: string, callID: string, at: number): void;
  onFirstToken(sessionID: string, at: number): void;
  turnOf(sessionID: string): TurnMetrics;
  attributionOf(sessionID: string): ModelAttribution;
  forget(sessionID: string): void;
  dispose(): void;
}

export function createMetrics(): V2Metrics {
  const sessions = new Map<string, SessionMetrics>();

  function get(sessionID: string): SessionMetrics {
    let state = sessions.get(sessionID);
    if (!state) {
      state = {
        turnStartedAt: null,
        firstTokenAt: null,
        toolMs: 0,
        interrupted: false,
        runningTools: new Map(),
        attribution: { key: "default" },
      };
      sessions.set(sessionID, state);
    }
    return state;
  }

  function attributionFor(sessionID: string): ModelAttribution {
    return sessions.get(sessionID)?.attribution ?? { key: "default" };
  }

  return {
    onExecutionStarted(sessionID, at) {
      const state = get(sessionID);
      state.turnStartedAt = at;
      state.firstTokenAt = null;
      state.toolMs = 0;
      state.interrupted = false;
      state.runningTools.clear();
    },

    onExecutionSettled(sessionID, interrupted) {
      get(sessionID).interrupted = interrupted;
    },

    onStepStarted(sessionID, model, agent) {
      const state = get(sessionID);
      state.attribution = {
        key: model
          ? `${model.providerID}/${model.id}${model.variant ? `#${model.variant}` : ""}`
          : state.attribution.key,
        model: model ?? state.attribution.model,
        agent: agent ?? state.attribution.agent,
      };
    },

    onToolCalled(sessionID, callID, at) {
      get(sessionID).runningTools.set(callID, at);
    },

    onToolSettled(sessionID, callID, at) {
      const state = get(sessionID);
      const startedAt = state.runningTools.get(callID);
      if (startedAt === undefined) {
        return;
      }
      state.runningTools.delete(callID);
      if (at > startedAt) {
        state.toolMs += at - startedAt;
      }
    },

    onFirstToken(sessionID, at) {
      const state = get(sessionID);
      if (state.firstTokenAt === null) {
        state.firstTokenAt = at;
      }
    },

    turnOf(sessionID) {
      const state = sessions.get(sessionID);
      if (!state) {
        return { ttftMs: 0, toolMs: 0, interrupted: false };
      }
      const ttftMs =
        state.turnStartedAt !== null && state.firstTokenAt !== null
          ? Math.max(0, state.firstTokenAt - state.turnStartedAt)
          : 0;
      return { ttftMs, toolMs: state.toolMs, interrupted: state.interrupted };
    },

    attributionOf: attributionFor,

    forget(sessionID) {
      sessions.delete(sessionID);
    },

    dispose() {
      sessions.clear();
    },
  };
}
