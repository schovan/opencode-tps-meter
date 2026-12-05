import type { V2UnknownEvent } from "../v2/types.js";

export const fixtureModel = { providerID: "openai", id: "gpt-5" };

export function modelStep(sessionID: string, assistantMessageID: string, created: number): V2UnknownEvent {
  return {
    type: "session.step.started",
    created,
    data: { sessionID, assistantMessageID, model: fixtureModel },
  };
}

/** Generic UI/timing fixtures use a supported model unless they specify their own. */
export function withModelSteps(handle: (event: V2UnknownEvent) => void) {
  const started = new Set<string>();
  return (event: V2UnknownEvent) => {
    const { sessionID, assistantMessageID } = event.data ?? {};
    if (typeof sessionID === "string" && sessionID) {
      switch (event.type) {
        case "session.step.started":
          started.add(sessionID);
          event = { ...event, data: { model: fixtureModel, ...event.data } };
          break;
        case "session.text.delta":
        case "session.reasoning.delta":
        case "session.tool.input.delta":
        case "session.tool.input.ended":
          if (!started.has(sessionID) && typeof event.data?.delta !== "number") {
            started.add(sessionID);
            handle(modelStep(sessionID, String(assistantMessageID), Number(event.created)));
          }
          break;
        case "session.step.ended":
        case "session.step.failed":
        case "session.idle":
          started.delete(sessionID);
          break;
      }
    }
    handle(event);
  };
}
