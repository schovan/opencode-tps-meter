import { describe, expect, it } from "bun:test";
import { loadConfigSync } from "../config.js";
import { formatMeterText, type MeterReading } from "../format.js";

const reading: MeterReading = {
  instantTps: 50,
  avgTps: 40,
  totalTokens: 80,
  elapsedMs: 2000,
  active: true,
  cacheReadTokens: 91,
  inputTokens: 9,
  sessionCacheReadTokens: 64,
  sessionInputTokens: 36,
};

describe("formatMeterText", () => {
  const config = loadConfigSync({
    showInstant: true, showAverage: true, showTotalTokens: true, showElapsed: false, showCacheHit: true,
  });

  it("shows the selected tokenizer on live and settled readings even when cache usage is present", () => {
    expect(formatMeterText({ ...reading, tokenizer: "llama.cpp" }, config))
      .toBe("50.0 TPS · avg 40.0 · 80 tok · tokenizer llama.cpp");
    expect(formatMeterText({ ...reading, active: false, tokenizer: "o200k_base" }, config))
      .toBe("40.0 TPS · avg 40.0 · 80 tok · tokenizer o200k_base");
  });

  it("omits the tokenizer label when no tokenizer was selected", () => {
    expect(formatMeterText(reading, config)).toBe("50.0 TPS · avg 40.0 · 80 tok");
  });
});
