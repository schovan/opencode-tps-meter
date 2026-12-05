import type { V2Meter } from "../src/v2/meter.js";

export function startModelStep(meter: V2Meter, sessionID: string, assistantMessageID: string, created: number) {
  meter.handleEvent({
    type: "session.step.started",
    created,
    data: { sessionID, assistantMessageID, model: { providerID: "openai", id: "gpt-5" } },
  });
}
