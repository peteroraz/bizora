import type { CaptureTarget } from "@bizora/contracts";

/** What a capture model is given. Media is in memory only and never stored (ADR-018). */
export type CaptureModelRequest = {
  target: CaptureTarget;
  fields: readonly string[];
  files: { mimeType: string; data: string }[];
  note: string | undefined;
  /** Today in the business's time zone (YYYY-MM-DD), so "yesterday" can be turned into a date. */
  today: string;
  /** The business's product names, so handwritten or spoken names can be matched to them. */
  productNames: string[];
  currency: string;
};

/** Tokens a read used, as the model reports them: what was sent, and what came back including its thinking (ADR-093). */
export type CaptureUsage = { tokensIn: number; tokensOut: number; /** Of tokensIn, those from sound, which some models price higher (ADR-094). */ audioIn?: number };

/**
 * The model's raw answer. It is untrusted and is checked by CaptureService before anyone sees it. With `onText`, the
 * answer is streamed: `onText` gets the whole text so far each time more arrives, so rows can be shown early (ADR-119).
 */
export type CaptureModel = {
  readonly name: string;
  extract(request: CaptureModelRequest, signal: AbortSignal, onUsage?: (usage: CaptureUsage) => void, onText?: (textSoFar: string) => void): Promise<unknown>;
};

export const CAPTURE_MODEL = Symbol("CAPTURE_MODEL");
