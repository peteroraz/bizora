import { z } from "zod";
import { ONLINE_HOME_PHOTO_MAX } from "./online.js";
import { PRODUCT_PHOTO_MAX } from "./stock.js";

/**
 * Plans, subscriptions and payments (ADR-087). Bukzora sells plans by hand: a trader pays outside the app, Bukzora
 * records the payment and switches the plan on for a number of months. The plan in force is worked out from the dates
 * on every request; with none in force the business is on its base plan (Free).
 */
export const PLAN_MONTHS = [1, 3, 6, 12] as const;
export type PlanMonths = (typeof PLAN_MONTHS)[number];

export const PLAN_KINDS = ["free", "paid", "internal"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

/** Features a plan can switch on or off. The keys are the plan's own; the words are for people. */
export const PAID_FEATURES = ["ai", "online", "whatsapp_automation"] as const;
export type PaidFeature = (typeof PAID_FEATURES)[number];

export const BILLING_PAYMENT_METHODS = ["transfer", "cash", "pos", "other"] as const;
export type BillingPaymentMethod = (typeof BILLING_PAYMENT_METHODS)[number];

/** A photo or PDF of a payment: big enough for a bank PDF, small once a photo is shrunk on the phone (ADR-097). */
export const PAYMENT_PROOF_MAX_BYTES = 2 * 1024 * 1024;

const minor = z.string().regex(/^[1-9]\d{0,14}$/, "Enter the amount in kobo, more than 0.");
const reason = z.string().trim().min(3, "Say why, in a few words.").max(300);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03.");

export const planEditSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).nullable().optional(),
    maxBranches: z.number().int().min(1).max(10_000),
    maxStaff: z.number().int().min(0).max(100_000),
    maxDevices: z.number().int().min(0).max(10_000),
    /** AI credits a month (ADR-120). */
    aiMonthlyCredits: z.number().int().min(0).max(10_000_000),
    /** ADR-103. Left out: the plan keeps what it has. productPhotos and homePhotos null: the most there is; onlineItems null: no limit. */
    productPhotos: z.number().int().min(1).max(PRODUCT_PHOTO_MAX).nullable().optional(),
    homePhotos: z.number().int().min(0).max(ONLINE_HOME_PHOTO_MAX).nullable().optional(),
    onlineItems: z.number().int().min(1).max(100_000).nullable().optional(),
    features: z.object({ ai: z.boolean(), online: z.boolean(), whatsapp_automation: z.boolean() }).strict(),
    retired: z.boolean().optional(),
    reason,
  })
  .strict();
export type PlanEdit = z.infer<typeof planEditSchema>;

export const planCreateSchema = planEditSchema.extend({ code: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,30}$/, "Letters, numbers and _ only.") }).strict();

/** Prices in kobo per length; a length left out is not for sale. */
export const planPricesSchema = z
  .object({
    currency: z.literal("NGN").default("NGN"),
    prices: z.array(z.object({ months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]), priceMinor: minor }).strict()).max(4),
    reason,
  })
  .strict()
  .refine((value) => new Set(value.prices.map((price) => price.months)).size === value.prices.length, "Each length once.");

export const billingPaymentSchema = z
  .object({
    amountMinor: minor,
    currency: z.literal("NGN").default("NGN"),
    method: z.enum(BILLING_PAYMENT_METHODS),
    reference: z.string().trim().max(120).optional(),
    paidOn: day,
    note: z.string().trim().max(300).optional(),
    proof: z
      .object({ contentType: z.enum(["image/jpeg", "image/png", "application/pdf"]), dataBase64: z.string().min(16).max(Math.ceil(PAYMENT_PROOF_MAX_BYTES / 3) * 4 + 4, "That file is too large.") })
      .strict()
      .optional(),
  })
  .strict();

export const billingPaymentVoidSchema = z.object({ reason }).strict();

/** Switch a plan on: paid (with a recorded payment) or free time (trial, goodwill), now or after the current one. */
export const subscriptionStartSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("payment"), planCode: z.string().max(32), months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]), paymentId: z.string().uuid(), start: z.enum(["today", "after_current"]).default("after_current"), reason: z.string().trim().max(500).optional() }).strict(),
  z.object({ source: z.literal("free_time"), planCode: z.string().max(32), days: z.number().int().min(1).max(366), start: z.enum(["today", "after_current"]).default("after_current"), reason }).strict(),
]);
export type SubscriptionStart = z.infer<typeof subscriptionStartSchema>;

export const subscriptionEndSchema = z.object({ reason }).strict();

/**
 * ADR-088 and ADR-097: asking Bukzora to upgrade or renew. The owner picks a plan and a length, and sees its price,
 * which is kept with the request. Bukzora answers with an offer of exactly that, which the owner accepts with
 * Bukzora's payment conditions and refund policy before seeing where to pay. The owner then sends what they paid,
 * with evidence. One staff member records the payment and another switches the plan on. Nothing the owner asked
 * for or sent is changed by staff: they can only send it back, or reject it, with a reason.
 */
const months = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]);
export const PLAN_REQUEST_STATUSES = ["open", "offered", "paid_claimed", "payment_recorded", "done", "closed", "cancelled"] as const;
export type PlanRequestStatus = (typeof PLAN_REQUEST_STATUSES)[number];
export const PLAN_REQUEST_OPEN = ["open", "offered", "paid_claimed", "payment_recorded"] as const;
/** Days an offer can be paid against. Fixed, so nothing about an offer is typed by staff. */
export const PLAN_OFFER_DAYS = 7;

/** The owner's request: a plan and length that have a price, and anything Bukzora should know. */
export const planRequestSchema = z
  .object({
    planCode: z.string().trim().min(1).max(32),
    months,
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** The owner accepts the payment conditions and refund policy shown with the offer, by their version. */
export const planTermsAcceptSchema = z.object({ version: z.number().int().min(1), accept: z.literal(true) }).strict();

/** What the owner paid, and a photo or PDF of it. */
export const planEvidenceSchema = z
  .object({
    amountMinor: minor,
    method: z.enum(BILLING_PAYMENT_METHODS),
    paidOn: day,
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(300).optional(),
    evidence: z
      .object({ contentType: z.enum(["image/jpeg", "image/png", "application/pdf"]), dataBase64: z.string().min(16).max(Math.ceil(PAYMENT_PROOF_MAX_BYTES / 3) * 4 + 4, "That file is too large.") })
      .strict(),
  })
  .strict();

/** Staff confirm they have seen the money in Bukzora's account; nothing else is typed. */
export const planRecordSchema = z.object({ seenInAccount: z.literal(true) }).strict();

/** Sending the owner's payment back, or rejecting an upgrade: always with a reason the owner or the log will see. */
export const planReasonSchema = z.object({ reason }).strict();

/** Bukzora's payment conditions and refund policy for plans. Every change is a new version; owners accept a version. */
export const billingTermsSchema = z
  .object({
    paymentConditions: z.string().trim().min(20).max(3000),
    refundPolicy: z.string().trim().min(50).max(8000),
    reason,
  })
  .strict();

export const planRequestCloseSchema = z.object({ reason }).strict();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

/** Bukzora's own details: printed on payment receipts, and the account owners pay into. */
export const billingSettingsSchema = z
  .object({
    companyName: z.string().trim().min(2).max(160),
    companyAddress: optionalText(300),
    companyContact: optionalText(200),
    bankName: optionalText(120),
    accountName: optionalText(160),
    accountNumber: z
      .string()
      .trim()
      .regex(/^\d{6,20}$/, "Type the account number, digits only.")
      .or(z.literal(""))
      .transform((value) => (value === "" ? null : value))
      .nullable()
      .optional(),
    paymentNote: optionalText(300),
    reason,
  })
  .strict();
