import { startModelStep } from "./modelStep.js";
import { createMeter } from "../src/v2/meter.js";
import { loadConfigSync } from "../src/config.js";

function run(label: string, deltas: number, chunk: string) {
  process.env.TPS_METER_UPDATE_INTERVAL_MS = "50";
  const meter = createMeter(loadConfigSync());
  const base = Date.now();
  startModelStep(meter, "s", "m", base);
  const t0 = performance.now();
  for (let i = 0; i < deltas; i++) {
    meter.handleEvent({
      id: `e${i}`, created: base + i * 20, type: "session.reasoning.delta",
      data: { sessionID: "s", assistantMessageID: "m", ordinal: 0, delta: chunk },
    } as never);
  }
  const t1 = performance.now();
  meter.dispose();
  const total = t1 - t0;
  console.log(`  ${label.padEnd(30)} ${total.toFixed(1).padStart(8)}ms ${((total / deltas) * 1000).toFixed(1).padStart(8)}us/delta`);
}

const chunk = "the quick brown fox jumps over ";
console.log("OpenCode 2 reasoning with the o200k_base tokenizer:");
run("400 deltas (12k chars)", 400, chunk);
run("2000 deltas (62k chars)", 2000, chunk);
run("6000 deltas (186k chars)", 6000, chunk);
