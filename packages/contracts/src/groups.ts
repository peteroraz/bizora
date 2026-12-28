import { z } from "zod";
import { BOOK_CURRENCIES } from "./spaces.js";

/**
 * Bukzora Cooperatives (ADR-131, plan document 1 section 1.4): groups that run contributions. A group is a space of
 * kind "group" (ADR-107) with a profile and rules. The group's money stays in its own accounts or with its collector;
 * Bukzora keeps the records.
 */

/** Rotating: everyone pays each round and one or more collect the pot. Savings: each member saves into their own balance. */
export const GROUP_KINDS = ["rotating", "savings"] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];

export const GROUP_FREQUENCIES = ["daily", "weekly", "every_2_weeks", "monthly"] as const;
export type GroupFrequency = (typeof GROUP_FREQUENCIES)[number];

/**
 * The names groups use, each a setting of one of the two kinds with sensible defaults (section 1.4). "Other" lets
 * the organiser choose the kind.
 */
export const GROUP_LABELS = ["ajo", "esusu", "adashe", "alajo", "thrift", "cooperative", "welfare", "other"] as const;
export type GroupLabel = (typeof GROUP_LABELS)[number];
export const GROUP_LABEL_DEFAULTS: Record<GroupLabel, { kind: GroupKind | null; frequency: GroupFrequency }> = {
  ajo: { kind: "rotating", frequency: "weekly" },
  esusu: { kind: "rotating", frequency: "monthly" },
  adashe: { kind: "rotating", frequency: "weekly" },
  // Daily collection: a savings group with daily rounds and a collector, settled monthly.
  alajo: { kind: "savings", frequency: "daily" },
  thrift: { kind: "savings", frequency: "weekly" },
  cooperative: { kind: "savings", frequency: "monthly" },
  welfare: { kind: "savings", frequency: "monthly" },
  other: { kind: null, frequency: "monthly" },
};

export const GROUP_PAYOUT_ORDERS = ["fixed", "lot", "organiser"] as const;
export type GroupPayoutOrder = (typeof GROUP_PAYOUT_ORDERS)[number];

const minor = (message: string) => z.string().regex(/^\d{1,15}$/, message);
const positiveMinor = z.string().regex(/^[1-9]\d{0,14}$/, "Enter an amount more than 0.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-05.");
const approvers = z.union([z.literal(1), z.literal(2)]);

/**
 * A group's rules (section 1.4): plain fields, not legal text, with "other rules" in the group's own words. Saved as a
 * version that applies from a date; past rounds keep the rules they ran under (ADR-131).
 */
export const groupRulesSchema = z
  .object({
    contributionMinor: positiveMinor,
    frequency: z.enum(GROUP_FREQUENCIES),
    startOn: day,
    /** Rotating groups: how the payout order is decided, and how many collect each round. */
    payoutOrder: z.enum(GROUP_PAYOUT_ORDERS).nullable().default(null),
    payoutsPerRound: z.number().int().min(1).max(10).default(1),
    /** Taken from each payout or each round, if the group charges one; 0 when not. */
    adminFeeMinor: minor("Enter the fee, or 0.").default("0"),
    /** A missed payment: the penalty (0 for none) after this many days of grace. */
    penalty: z.object({ amountMinor: minor("Enter the penalty, or 0."), graceDays: z.number().int().min(0).max(60) }).default({ amountMinor: "0", graceDays: 0 }),
    /** Savings groups: notice before a withdrawal, the balance that must stay, and the fee. */
    withdrawal: z.object({ noticeDays: z.number().int().min(0).max(90), minBalanceMinor: minor("Enter the amount, or 0."), feeMinor: minor("Enter the fee, or 0.") }).nullable().default(null),
    /** How many officers must approve, besides whoever asked (section "Approvals"). */
    approvals: z.object({ payouts: approvers, withdrawals: approvers, corrections: approvers }).default({ payouts: 1, withdrawals: 1, corrections: 1 }),
    otherRules: z.string().trim().max(2000).nullable().default(null),
  })
  .strict();
export type GroupRules = z.infer<typeof groupRulesSchema>;

/** Checks the rules against the group's kind: rotating needs a payout order, savings needs withdrawal rules. */
export function rulesProblems(kind: GroupKind, rules: GroupRules): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  if (kind === "rotating" && !rules.payoutOrder) problems.push({ field: "payoutOrder", message: "Choose how the payout order is decided." });
  if (kind === "rotating" && rules.withdrawal) problems.push({ field: "withdrawal", message: "Withdrawal rules are for savings groups." });
  if (kind === "savings" && !rules.withdrawal) problems.push({ field: "withdrawal", message: "Set the withdrawal rules." });
  if (kind === "savings" && rules.payoutOrder) problems.push({ field: "payoutOrder", message: "A payout order is for rotating groups." });
  return problems;
}

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** The group's profile (section 1.4). The contact phone is checked loosely: groups type it as they know it. */
export const groupProfileSchema = z.object({
  description: optionalText(300),
  state: optionalText(60),
  area: optionalText(120),
  contactName: optionalText(120),
  contactPhone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a phone number.").nullable().optional(),
  registrationNo: optionalText(60),
  showMemberNames: z.boolean().optional(),
});

export const groupCreateSchema = groupProfileSchema.extend({
  name: z.string().trim().min(1, "Give the group a name.").max(120),
  label: z.enum(GROUP_LABELS),
  /** Only for "other"; otherwise the label decides it. */
  kind: z.enum(GROUP_KINDS).optional(),
  currency: z.enum(BOOK_CURRENCIES),
  timeZone: z.string().min(1).max(64).default("Africa/Lagos"),
  rules: groupRulesSchema,
});

export const groupUpdateSchema = groupProfileSchema.extend({
  name: z.string().trim().min(1, "Give the group a name.").max(120).optional(),
});

/** A rule change: new rules, from a date that is today or later, and not before the last change's date. */
export const groupRuleChangeSchema = z.object({ effectiveFrom: day, rules: groupRulesSchema }).strict();

/** The kind a label means, or the chosen kind for "other". */
export function groupKindFor(label: GroupLabel, chosen?: GroupKind): GroupKind | null {
  return GROUP_LABEL_DEFAULTS[label].kind ?? chosen ?? null;
}
