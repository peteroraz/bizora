import { z } from "zod";

/**
 * Support inbox (ADR-085). Traders report a problem or an idea from the app; it reaches Bukzora's Admin portal as a
 * case, with what the app knows about where they were. Bukzora staff keep notes, tag businesses and can reply.
 */
export const SUPPORT_REPORT_KINDS = ["problem", "idea"] as const;
export type SupportReportKind = (typeof SUPPORT_REPORT_KINDS)[number];

export const CASE_STATUSES = ["open", "waiting", "solved"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** Reports a person can send a day; enough for real problems, not for a flood. */
export const SUPPORT_REPORTS_PER_DAY = 10;
export const SUPPORT_SCREENSHOT_MAX_BYTES = 600 * 1024;

export const supportReportSchema = z
  .object({
    kind: z.enum(SUPPORT_REPORT_KINDS).default("problem"),
    message: z.string().trim().min(5, "Say what happened, in a few words.").max(1000),
    /** The screen they came from: a path in the app, never a query string. */
    page: z
      .string()
      .trim()
      .max(200)
      .regex(/^\/[A-Za-z0-9/_\-[\]]*$/, "Not a page in the app.")
      .optional(),
    appVersion: z.string().trim().max(40).optional(),
    online: z.boolean().optional(),
    waitingOffline: z.number().int().min(0).max(100_000).optional(),
    supportCode: z.string().trim().max(60).optional(),
    screenshot: z
      .object({
        contentType: z.enum(["image/jpeg", "image/png"]),
        dataBase64: z.string().min(16).max(Math.ceil(SUPPORT_SCREENSHOT_MAX_BYTES / 3) * 4 + 4, "That picture is too large."),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SupportReportInput = z.infer<typeof supportReportSchema>;

const body = z.string().trim().min(2, "Write something first.").max(2000);

export const caseOpenSchema = z.object({ businessId: z.string().uuid(), title: z.string().trim().min(3).max(160), note: body.optional() }).strict();
export const caseUpdateSchema = z
  .object({ status: z.enum(CASE_STATUSES).optional(), ownerStaffId: z.string().uuid().nullable().optional() })
  .strict()
  .refine((value) => value.status !== undefined || value.ownerStaffId !== undefined, "Nothing to change.");
/** A note is for Bukzora staff only; a reply also goes to the person who reported it. */
export const caseNoteSchema = z.object({ body, toTrader: z.boolean().default(false) }).strict();
export const businessNoteSchema = z.object({ body }).strict();
export const businessTagSchema = z
  .object({ tag: z.string().trim().toLowerCase().min(2).max(40).regex(/^[a-z0-9][a-z0-9 -]*$/, "Letters, numbers, spaces and dashes only.") })
  .strict();
export const caseListSchema = z
  .object({ status: z.enum([...CASE_STATUSES, "all"]).default("open"), mine: z.coerce.boolean().default(false), businessId: z.string().uuid().optional() })
  .strict();
