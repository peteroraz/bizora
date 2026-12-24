import { z } from "zod";

/**
 * What running Bukzora costs (ADR-093), for Bukzora staff only. Three sources:
 * - Google's own daily bill, from its billing export to BigQuery, by service;
 * - other services paid monthly (GitHub, email, domains, registration), entered by staff;
 * - each business's activity, measured by Bukzora as it happens and priced at the rates below.
 * Costs are in US dollars. Amounts are kept as whole millionths of a dollar ("micros") in strings.
 */

/** What Bukzora measures, per business and day. Every activity also has a detail, such as the screen or the AI target. */
export const COST_ACTIVITIES = ["request", "ai_read", "email", "pdf", "push", "storage"] as const;
export type CostActivity = (typeof COST_ACTIVITIES)[number];

/** The prices that measured activity is costed at. Each has a date from which it applies, so a price change keeps old days as they were. */
export const COST_RATES = {
  "ai.input": { unit: "1M AI tokens sent", per: 1_000_000 },
  "ai.output": { unit: "1M AI tokens back", per: 1_000_000 },
  /** Sound sent to the model, which costs more than text (ADR-120). */
  "ai.audio": { unit: "1M AI audio tokens sent", per: 1_000_000 },
  "server.cpu": { unit: "vCPU-second of server time", per: 1 },
  "server.memory": { unit: "GiB-second of server memory", per: 1 },
  request: { unit: "1M requests", per: 1_000_000 },
  egress: { unit: "GB sent to phones", per: 1_000_000_000 },
  email: { unit: "email", per: 1 },
  storage: { unit: "GB stored for a month", per: 1_000_000_000 },
} as const;
export type CostRateKey = keyof typeof COST_RATES;
export const COST_RATE_KEYS = Object.keys(COST_RATES) as CostRateKey[];

/** A dollar amount as people type it: up to 6 decimals. */
const dollars = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,9})?$/, "Enter an amount in US dollars, such as 1.50.");
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date as YYYY-MM-DD.");

export const costRateSetSchema = z.object({
  key: z.enum(COST_RATE_KEYS as [CostRateKey, ...CostRateKey[]]),
  usd: dollars,
  effectiveFrom: isoDay,
  reason: z.string().trim().min(3, "Say why the price changed.").max(300),
});

/** Who a fixed cost is paid to. Google's are left out on days that Google's own bill covers, so nothing is counted twice. */
export const FIXED_COST_PROVIDERS = ["google", "other"] as const;
export const fixedCostSchema = z.object({
  name: z.string().trim().min(2).max(120),
  provider: z.enum(FIXED_COST_PROVIDERS),
  monthlyUsd: dollars,
  startsOn: isoDay,
  endsOn: isoDay.nullable().default(null),
  note: z.string().trim().max(300).nullable().default(null),
});
export type FixedCostInput = z.infer<typeof fixedCostSchema>;

/** Days, weeks, months or years: the totals are shown for one, with the ones before it for comparison. */
export const COST_PERIODS = ["day", "week", "month", "year"] as const;
export type CostPeriod = (typeof COST_PERIODS)[number];

export type CostMoney = string;
export type CostBucket = { start: string; end: string; googleMicros: CostMoney | null; otherMicros: CostMoney; measuredMicros: CostMoney; totalMicros: CostMoney };
export type CostActivityLine = { activity: CostActivity; detail: string; count: string; tokensIn: string; tokensOut: string; serverMs: string; bytes: string; costMicros: CostMoney };
export type CostBusinessLine = {
  tenantId: string | null;
  /** A business; Bukzora's own work (sign-in, admin, jobs); or AI reads for people's books, which have no business (ADR-124). */
  kind: "business" | "bukzora" | "my_books";
  name: string;
  aiReads: string;
  requests: string;
  emails: string;
  storedBytes: string;
  measuredMicros: CostMoney;
  sharedMicros: CostMoney;
  totalMicros: CostMoney;
};
