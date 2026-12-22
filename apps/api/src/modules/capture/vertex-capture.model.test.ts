import { CAPTURE_FIELDS } from "@bizora/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.fn();
const generateContentStream = vi.fn();
const constructed: unknown[] = [];
vi.mock("@google/genai", () => ({
  ThinkingLevel: { MINIMAL: "MINIMAL", LOW: "LOW", MEDIUM: "MEDIUM", HIGH: "HIGH" },
  GoogleGenAI: class {
    models = { generateContent, generateContentStream };
    constructor(options: unknown) {
      constructed.push(options);
    }
  },
}));

const { VertexCaptureModel } = await import("./vertex-capture.model.js");

describe("Gemini on Vertex AI", () => {
  beforeEach(() => generateContent.mockReset());

  it("signs in to the organization's own project and asks for JSON rows with the photo attached", async () => {
    generateContent.mockResolvedValue({ text: '{"rows":[{"product":"Peak Milk"}],"warnings":[],"transcript":""}' });
    const model = new VertexCaptureModel({ project: "bizora-staging", location: "global", model: "gemini-3.1-flash-lite" });
    const signal = new AbortController().signal;
    const answer = await model.extract(
      { target: "stock_in", fields: CAPTURE_FIELDS.stock_in, files: [{ mimeType: "image/jpeg", data: "AAAA" }], note: undefined, today: "2026-11-16", productNames: ["Peak Milk"], currency: "NGN" },
      signal,
    );
    expect(answer).toEqual({ rows: [{ product: "Peak Milk" }], warnings: [], transcript: "" });
    expect(constructed[0]).toEqual({ vertexai: true, project: "bizora-staging", location: "global" });
    const call = generateContent.mock.calls[0]?.[0];
    expect(call.model).toBe("gemini-3.1-flash-lite");
    expect(call.contents[0].parts[0]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "AAAA" } });
    expect(call.contents[0].parts[1].text).toContain("Peak Milk");
    expect(call.config).toMatchObject({ responseMimeType: "application/json", temperature: 0, abortSignal: signal });
    expect(call.config.systemInstruction).toContain("DATA");
  });

  it("leaves thinking to the model unless a level is set, and reports the tokens used (ADR-094)", async () => {
    generateContent.mockResolvedValue({ text: '{"rows":[],"warnings":[],"transcript":""}', usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300, thoughtsTokenCount: 50, promptTokensDetails: [{ modality: "AUDIO", tokenCount: 750 }, { modality: "TEXT", tokenCount: 450 }] } });
    const request = { target: "sales" as const, fields: CAPTURE_FIELDS.sales, files: [{ mimeType: "audio/webm", data: "AAAA" }], note: undefined, today: "2026-12-08", productNames: [], currency: "NGN" };
    const usage: unknown[] = [];
    await new VertexCaptureModel({ project: "p", location: "global", model: "gemini-3.1-flash-lite" }).extract(request, new AbortController().signal, (used) => usage.push(used));
    expect(generateContent.mock.calls[0]?.[0].config.thinkingConfig).toBeUndefined();
    expect(usage).toEqual([{ tokensIn: 1200, tokensOut: 350, audioIn: 750 }]);
    await new VertexCaptureModel({ project: "p", location: "global", model: "gemini-3.1-flash-lite", thinking: "low" }).extract(request, new AbortController().signal);
    expect(generateContent.mock.calls[1]?.[0].config.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
  });

  it("streams the answer when asked, passing on the text so far and the tokens from the last piece (ADR-119)", async () => {
    async function* pieces() {
      yield { text: '{"rows":[{"product":"Peak' };
      yield { text: ' Milk"}],"warnings":[],' };
      yield { text: '"transcript":""}', usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 40, thoughtsTokenCount: 0 } };
    }
    generateContentStream.mockResolvedValue(pieces());
    const seen: string[] = [];
    const usage: unknown[] = [];
    const answer = await new VertexCaptureModel({ project: "p", location: "global", model: "m", thinking: "minimal" }).extract(
      { target: "stock_count", fields: CAPTURE_FIELDS.stock_count, files: [{ mimeType: "audio/webm", data: "AAAA" }], note: undefined, today: "2026-12-21", productNames: [], currency: "NGN" },
      new AbortController().signal,
      (used) => usage.push(used),
      (text) => seen.push(text),
    );
    expect(generateContent).not.toHaveBeenCalled();
    expect(generateContentStream.mock.calls[0]?.[0].config.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(generateContentStream.mock.calls[0]?.[0].config.responseSchema.propertyOrdering).toEqual(["rows", "warnings", "transcript"]);
    expect(seen).toEqual(['{"rows":[{"product":"Peak', '{"rows":[{"product":"Peak Milk"}],"warnings":[],', '{"rows":[{"product":"Peak Milk"}],"warnings":[],"transcript":""}']);
    expect(answer).toEqual({ rows: [{ product: "Peak Milk" }], warnings: [], transcript: "" });
    expect(usage).toEqual([{ tokensIn: 900, tokensOut: 40, audioIn: 0 }]);
  });

  it("asks for what was said only for a sale spoken at the counter (ADR-119)", async () => {
    const { captureInstructions } = await import("./capture-prompt.js");
    const base = { fields: CAPTURE_FIELDS.cart, files: [{ mimeType: "audio/webm", data: "AAAA" }], note: undefined, today: "2026-12-21", productNames: [], currency: "NGN" };
    expect(captureInstructions({ ...base, target: "cart" }).system).toContain("also return what was said");
    expect(captureInstructions({ ...base, target: "stock_count", fields: CAPTURE_FIELDS.stock_count }).system).toContain("transcript is always empty");
  });

  it("reports an answer that is not JSON as a failure", async () => {
    generateContent.mockResolvedValue({ text: "Sorry, I cannot read this." });
    const model = new VertexCaptureModel({ project: "p", location: "global", model: "m" });
    await expect(
      model.extract({ target: "sales", fields: CAPTURE_FIELDS.sales, files: [{ mimeType: "audio/webm", data: "AAAA" }], note: undefined, today: "2026-11-16", productNames: [], currency: "NGN" }, new AbortController().signal),
    ).rejects.toThrow("not valid JSON");
  });
});
