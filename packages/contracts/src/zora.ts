import { z } from "zod";

/**
 * Zora, Bukzora's assistant (ADR-096). Basic Zora answers in the app from the help articles, with no AI. The app
 * records each question and how sure the answer was, so Bukzora can see what Zora could not answer.
 */
export const ZORA_CONFIDENCE = ["sure", "likely", "unsure", "none"] as const;
export type ZoraConfidence = (typeof ZORA_CONFIDENCE)[number];

/** Questions one person can record a day: plenty for real use, and a stop to a script filling the table. */
export const ZORA_QUESTIONS_PER_DAY = 200;
/** Days a question is kept, then deleted: they are for improving help, not a record of the business. */
export const ZORA_KEEP_DAYS = 180;

export const zoraQuestionSchema = z.object({
  question: z.string().trim().min(2).max(300),
  /** The article Zora answered with, or null when it found none. */
  articleId: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(80)
    .nullable(),
  confidence: z.enum(ZORA_CONFIDENCE),
  /** The screen the person asked from, for context. */
  page: z
    .string()
    .regex(/^\/app(\/[A-Za-z0-9/_\-[\]]*)?$/)
    .max(200)
    .optional(),
});
export type ZoraQuestionInput = z.infer<typeof zoraQuestionSchema>;

export const zoraFeedbackSchema = z.object({ helpful: z.boolean() });
