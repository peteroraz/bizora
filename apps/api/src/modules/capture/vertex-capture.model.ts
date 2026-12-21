import { GoogleGenAI, ThinkingLevel, type GenerateContentResponseUsageMetadata } from "@google/genai";
import { captureInstructions, captureResponseSchema } from "./capture-prompt.js";
import type { CaptureModel, CaptureModelRequest, CaptureUsage } from "./capture-model.js";

/**
 * Gemini on Vertex AI, in the organization's own Google Cloud project. On Cloud Run it signs in as the API's
 * service account (Application Default Credentials), which needs the Vertex AI User role. No API keys.
 */
export type VertexThinking = "minimal" | "low" | "medium" | "high";

const THINKING: Record<VertexThinking, ThinkingLevel> = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };

export class VertexCaptureModel implements CaptureModel {
  readonly name: string;
  private readonly client: GoogleGenAI;
  private readonly thinking: VertexThinking | undefined;

  constructor(options: { project: string; location: string; model: string; thinking?: VertexThinking | undefined }) {
    this.name = options.model;
    this.thinking = options.thinking;
    this.client = new GoogleGenAI({ vertexai: true, project: options.project, location: options.location });
  }

  async extract(request: CaptureModelRequest, signal: AbortSignal, onUsage?: (usage: CaptureUsage) => void, onText?: (textSoFar: string) => void) {
    const { system, user } = captureInstructions(request);
    const call = {
      model: this.name,
      contents: [
        {
          role: "user",
          parts: [...request.files.map((file) => ({ inlineData: { mimeType: file.mimeType, data: file.data } })), { text: user }],
        },
      ],
      config: {
        systemInstruction: system,
        responseMimeType: "application/json",
        responseSchema: captureResponseSchema(request.fields) as never,
        temperature: 0,
        maxOutputTokens: 32_768,
        // How much the model thinks first (ADR-094). Left out, the model uses its own default.
        ...(this.thinking ? { thinkingConfig: { thinkingLevel: THINKING[this.thinking] } } : {}),
        abortSignal: signal,
      },
    };
    let text = "";
    let usage: GenerateContentResponseUsageMetadata | undefined;
    if (onText) {
      // ADR-119: the answer comes in pieces, so the first rows can be shown before the last are written.
      for await (const chunk of await this.client.models.generateContentStream(call)) {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        const piece = chunk.text ?? "";
        if (piece) {
          text += piece;
          onText(text);
        }
      }
    } else {
      const response = await this.client.models.generateContent(call);
      usage = response.usageMetadata;
      text = response.text ?? "";
    }
    // What Google bills: tokens sent, and tokens back including the model's thinking (ADR-093).
    if (usage) {
      const audioIn = (usage.promptTokensDetails ?? []).filter((part) => part.modality === "AUDIO").reduce((sum, part) => sum + (part.tokenCount ?? 0), 0);
      onUsage?.({ tokensIn: usage.promptTokenCount ?? 0, tokensOut: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), audioIn });
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error("The AI answer was not valid JSON.");
    }
  }
}
