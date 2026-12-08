import { describe, expect, it } from "vitest";
import { parseModelSpec, readCost, renderReport, sameValue, scoreRows, summarize, type SampleResult } from "./ai-compare-score.js";

describe("Comparing AI models on real samples (ADR-094)", () => {
  it("reads a model with an optional thinking level", () => {
    expect(parseModelSpec("gemini-3.1-flash-lite")).toEqual({ spec: "gemini-3.1-flash-lite", model: "gemini-3.1-flash-lite", thinking: undefined });
    expect(parseModelSpec(" gemini-3.1-flash-lite@low ")).toEqual({ spec: "gemini-3.1-flash-lite@low", model: "gemini-3.1-flash-lite", thinking: "low" });
    expect(() => parseModelSpec("gemini-3.1-flash-lite@lots")).toThrow("not a thinking level");
  });

  it("prices a read at the model's list price, sound at its own rate", () => {
    // Flash-Lite: 1,000 text tokens at $0.25, 1,000 sound tokens at $0.50, 1,000 back at $1.50 per million.
    expect(readCost("gemini-3.1-flash-lite", { tokensIn: 2000, audioIn: 1000, tokensOut: 1000 })).toBeCloseTo(0.00225, 10);
    // Flash from January: $1.50 in, $7.50 out.
    expect(readCost("gemini-3.8-flash", { tokensIn: 6000, tokensOut: 800 })).toBeCloseTo(0.015, 10);
    expect(readCost("some-other-model", { tokensIn: 1, tokensOut: 1 })).toBeNull();
  });

  it("treats a value as people mean it", () => {
    expect(sameValue("₦12,500", "12500")).toBe(true);
    expect(sameValue("12.0", "12")).toBe(true);
    expect(sameValue(" Peak  Milk ", "peak milk")).toBe(true);
    expect(sameValue("Peak Milk", "Peak Milk Tin")).toBe(false);
  });

  it("scores the cells a model got right, whatever order it lists the rows in", () => {
    const expected = [
      { product: "Peak Milk", quantity: "12", unitCost: "9,500" },
      { product: "Milo", quantity: "6", unitCost: "" },
    ];
    const got = [
      { product: "milo", quantity: "6" },
      { product: "Peak Milk", quantity: "10", unitCost: "9500" },
      { product: "Bournvita", quantity: "1" },
    ];
    // Peak Milk: product and cost right, quantity wrong (2 of 3). Milo: both filled cells right (2 of 2).
    expect(scoreRows(expected, got)).toEqual({ correct: 4, total: 5, missingRows: 0, extraRows: 1 });
    expect(scoreRows(expected, [])).toEqual({ correct: 0, total: 5, missingRows: 2, extraRows: 0 });
  });

  it("sums each model's accuracy, time and cost, and reports them on one escaped page", () => {
    const results: SampleResult[] = [
      {
        name: "delivery <1>",
        target: "stock_in",
        files: ["delivery.jpg"],
        expected: [{ product: "Peak Milk", quantity: "12" }],
        runs: [
          { spec: "a", model: "gemini-3.1-flash-lite", seconds: 2, usage: { tokensIn: 4000, tokensOut: 1000 }, cost: 0.0025, rows: [{ product: "Peak Milk", quantity: "12" }], warnings: [], transcript: "", error: null, score: { correct: 2, total: 2, missingRows: 0, extraRows: 0 } },
          { spec: "b", model: "x", seconds: 9, usage: null, cost: null, rows: [], warnings: [], transcript: "", error: "quota", score: null },
        ],
      },
    ];
    const [a, b] = summarize(results, ["a", "b"]);
    expect(a).toMatchObject({ reads: 1, failed: 0, accuracy: 1, averageSeconds: 2, totalCost: 0.0025, costPer1000: 2.5 });
    expect(b).toMatchObject({ reads: 1, failed: 1, accuracy: null, totalCost: null });
    const html = renderReport(results, ["a", "b"], "2026-12-08");
    expect(html).toContain("delivery &lt;1&gt;");
    expect(html).not.toContain("delivery <1>");
    expect(html).toContain("Failed: quota");
    expect(html).toContain("$2.50");
  });
});
