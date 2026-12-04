import { z } from "zod";

/**
 * Plans, subscriptions and payments (ADR-087). Bizora sells plans by hand: a trader pays outside the app, Bizora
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

export const PAYMENT_PROOF_MAX_BYTES = 1024 * 1024;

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
    aiDailyReads: z.number().int().min(0).max(10_000),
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

/** ADR-088: asking Bizora to upgrade or renew, Bizora's offer, and what Bizora prints and shows owners. */
const months = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]);
export const PLAN_REQUEST_OPEN = ["open", "offered", "paid_claimed"] as const;

/** The owner's request: a plan and length they have in mind (both optional) and what they need, in their words. */
export const planRequestSchema = z
  .object({
    planCode: z.string().trim().max(32).optional(),
    months: months.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** "I've paid": the owner tells Bizora to look for the money, with an optional bank reference. */
export const planPaidSchema = z.object({ note: z.string().trim().max(300).optional() }).strict();

/** Bizora's offer. The price is the list price unless staff type another one (logged). Valid for 1–30 days. */
export const planOfferSchema = z
  .object({
    planCode: z.string().trim().max(32),
    months,
    priceMinor: minor.optional(),
    validDays: z.number().int().min(1).max(30).default(7),
    message: z.string().trim().max(500).optional(),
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

/** Bizora's own details: printed on payment receipts, and the account owners pay into. */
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
