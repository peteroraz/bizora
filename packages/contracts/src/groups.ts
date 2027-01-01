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

/** "custom": the group's own list of dates (ADR-134), such as market days or the end of each harvest. */
export const GROUP_FREQUENCIES = ["daily", "weekly", "every_2_weeks", "monthly", "custom"] as const;
export const GROUP_CUSTOM_DATES_MAX = 400;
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
    /** Custom rounds only: the dates, in any order (they are sorted, and the first is the first round). */
    customDates: z.array(day).max(GROUP_CUSTOM_DATES_MAX, `At most ${GROUP_CUSTOM_DATES_MAX} dates.`).nullable().default(null),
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
  if (rules.frequency === "custom" && !rules.customDates?.length) problems.push({ field: "customDates", message: "Add the dates of the rounds." });
  if (rules.frequency !== "custom" && rules.customDates?.length) problems.push({ field: "customDates", message: "Dates are only for rounds on the group's own dates." });
  return problems;
}

/** Custom dates sorted with no repeats, and the first round set to the first of them; other rules unchanged. */
export function normalizeRules<T extends { frequency: string; startOn: string; customDates?: string[] | null }>(rules: T): T {
  if (rules.frequency !== "custom") return { ...rules, customDates: null };
  const dates = [...new Set(rules.customDates ?? [])].sort();
  return { ...rules, customDates: dates, startOn: dates[0] ?? rules.startOn };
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
  /** Keep members' next of kin, private to the owner and treasurer (ADR-132). Only the owner turns it on or off. */
  keepPrivateDetails: z.boolean().optional(),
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

// ---- Members (CO2, ADR-132) ----

export const COOP_MEMBER_STATUSES = ["active", "on_hold", "left"] as const;
export type CoopMemberStatus = (typeof COOP_MEMBER_STATUSES)[number];

/** The country a group's phone numbers are read in when typed without "+": by the group's money. */
export function phoneCountryFor(currency: string): string {
  return ({ NGN: "NG", GHS: "GH", KES: "KE", ZAR: "ZA", UGX: "UG", TZS: "TZ", RWF: "RW", XOF: "SN", XAF: "CM", USD: "US", GBP: "GB", EUR: "IE" } as Record<string, string>)[currency] ?? "NG";
}

const memberName = z.string().trim().min(1, "Type the member's name.").max(120);
const memberPhone = z.string().trim().max(32).nullable().optional();
const ownAmount = z.string().regex(/^[1-9]\d{0,14}$/, "Enter an amount more than 0, or leave it empty.").nullable().optional();

/** Adding one member. The id can be made on the phone, so adding the same member twice adds them once. */
export const coopMemberCreateSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: memberName,
    phone: memberPhone,
    joinedOn: day.optional(),
    contributionMinor: ownAmount,
    payoutPosition: z.number().int().min(1).max(1000).nullable().optional(),
  })
  .strict();

export const nextOfKinSchema = z
  .object({ name: z.string().trim().max(120), phone: z.string().trim().max(32).nullable().optional(), relationship: z.string().trim().max(60).nullable().optional() })
  .strict();

/** Changing a member. Leaving keeps their records; they can come back. Next of kin only where the group keeps it. */
export const coopMemberUpdateSchema = z
  .object({
    name: memberName.optional(),
    phone: memberPhone,
    status: z.enum(COOP_MEMBER_STATUSES).optional(),
    leftOn: day.nullable().optional(),
    contributionMinor: ownAmount,
    payoutPosition: z.number().int().min(1).max(1000).nullable().optional(),
    nextOfKin: nextOfKinSchema.nullable().optional(),
  })
  .strict();

export const COOP_IMPORT_MAX_LINES = 500;
/** joinedOn: the day everyone on the list joined (the group's first round, say); today when not given. */
export const coopMemberImportSchema = z.object({ text: z.string().max(40_000), dryRun: z.boolean().optional(), joinedOn: day.optional() }).strict();

export type PastedMember = { line: number; name: string; phone: string | null };
/** duplicate: the same member twice in this list; already_in: already in the group (checked by the server). */
export type PastedProblem = { line: number; text: string; problem: "bad_phone" | "no_name" | "too_many" | "duplicate" | "already_in" };

/** The same member, for spotting one pasted twice: the name without case or extra spaces, and the phone. */
export function memberKey(name: string, phone: string | null) {
  return `${name.toLowerCase().replace(/\s+/g, " ").trim()}|${phone ?? ""}`;
}

/**
 * Reads a list pasted from WhatsApp or a note: one member a line, a name and a phone in any order, with the
 * list's own numbering ("1.", "2)") or bullets left out. A line with no phone is a member with no phone. A phone
 * that isn't a real number is reported, never guessed (CO2).
 */
export function parseMemberList(text: string, country: string, check: (phone: string, country: string) => string | null): { members: PastedMember[]; problems: PastedProblem[] } {
  const members: PastedMember[] = [];
  const problems: PastedProblem[] = [];
  const seen = new Set<string>();
  const add = (member: PastedMember, raw: string) => {
    const key = memberKey(member.name, member.phone);
    if (seen.has(key)) {
      problems.push({ line: member.line, text: raw.trim().slice(0, 120), problem: "duplicate" });
      return;
    }
    seen.add(key);
    members.push(member);
  };
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = index + 1;
    const cleaned = raw.replace(/^\s*(?:\d{1,3}[.)]|[-*•·]|\[\d{1,2}\/\d{1,2}\/\d{2,4}[^\]]*\])\s*/, "").trim();
    if (!cleaned) return;
    if (members.length + problems.length >= COOP_IMPORT_MAX_LINES) {
      if (problems.at(-1)?.problem !== "too_many") problems.push({ line, text: raw.trim().slice(0, 120), problem: "too_many" });
      return;
    }
    // A run of 4 or more digits is a phone, real or not; shorter numbers ("Member 12") are part of the name.
    const found = [...cleaned.matchAll(/\+?\d[\d\s().-]*\d/g)].find((match) => match[0].replace(/\D/g, "").length >= 4) ?? null;
    const name = (found ? cleaned.replace(found[0], " ") : cleaned).replace(/[,;:|\t]+/g, " ").replace(/\s{2,}/g, " ").replace(/^[\s-]+|[\s-]+$/g, "").slice(0, 120);
    if (!name) {
      problems.push({ line, text: raw.trim().slice(0, 120), problem: "no_name" });
      return;
    }
    if (!found) {
      add({ line, name, phone: null }, raw);
      return;
    }
    const phone = check(found[0], country);
    if (!phone) {
      problems.push({ line, text: raw.trim().slice(0, 120), problem: "bad_phone" });
      return;
    }
    add({ line, name, phone }, raw);
  });
  return { members, problems };
}

/** Recording money a member paid (ADR-136). The id is made on the phone, so an offline record is saved once. */
export const COLLECTION_METHODS = ["cash", "transfer", "pos"] as const;
export type CollectionMethod = (typeof COLLECTION_METHODS)[number];
/** Where the money is now: with the collector who took it, the treasurer, or the group's bank account. */
export const COLLECTION_HOLDERS = ["collector", "treasurer", "bank"] as const;
export type CollectionHolder = (typeof COLLECTION_HOLDERS)[number];
/** Money pays rounds first, then penalties, then ahead; or the penalty first when the member said it is for that. */
export const COLLECTION_PAYS = ["rounds", "penalties"] as const;
export type CollectionPays = (typeof COLLECTION_PAYS)[number];
export const COLLECTION_STATUSES = ["reported", "verified", "rejected", "reversed"] as const;
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number];

export const coopCollectionCreateSchema = z
  .object({
    id: z.string().uuid(),
    memberId: z.string().uuid(),
    amountMinor: positiveMinor,
    method: z.enum(COLLECTION_METHODS),
    receivedOn: day,
    reference: optionalText(80),
    note: optionalText(200),
    heldBy: z.enum(COLLECTION_HOLDERS).optional(),
    /** What the member said it is for: their rounds (the usual) or the penalty they owe (ADR-137). */
    pays: z.enum(COLLECTION_PAYS).optional(),
    evidenceId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type CoopCollectionCreate = z.infer<typeof coopCollectionCreateSchema>;

/** Verifying: optionally, the rounds it pays first (in this order); the rest pays the oldest unpaid, then ahead. */
export const coopCollectionVerifySchema = z.object({ rounds: z.array(z.string().uuid()).max(100).optional() }).strict();
const reason = z.string().trim().min(2, "Say why, in a few words.").max(200);
export const coopCollectionRejectSchema = z.object({ reason }).strict();
export const coopCollectionReverseSchema = z.object({ reason: reason.optional() }).strict();

/**
 * Penalties (ADR-137): the treasurer adds the rules' penalty for rounds not paid by the end of the days of grace.
 * Each item is one member and one round; up to 500 at once ("Add all").
 */
export const COOP_PENALTIES_AT_ONCE = 500;
export const coopPenaltyAddSchema = z
  .object({ items: z.array(z.object({ memberId: z.string().uuid(), roundId: z.string().uuid() }).strict()).min(1, "Choose who the penalty is for.").max(COOP_PENALTIES_AT_ONCE) })
  .strict();
/** Waiving: the reason is needed to ask; agreeing to someone else's request needs none. */
export const coopPenaltyWaiveSchema = z.object({ reason: reason.optional() }).strict();
export const coopPenaltyDeclineSchema = z.object({}).strict();
export const PENALTY_STATUSES = ["owed", "paid", "waived"] as const;
export type PenaltyStatus = (typeof PENALTY_STATUSES)[number];

/** Where a collection's money is by default: the bank for a transfer or POS; for cash, whoever took it. */
export function defaultHolder(method: CollectionMethod, reporterIsCollector: boolean): CollectionHolder {
  if (method !== "cash") return "bank";
  return reporterIsCollector ? "collector" : "treasurer";
}

/**
 * Hand-overs (ADR-141, CO6): a collector hands the cash they hold to the treasurer or pays it into the group's bank
 * account; or the treasurer pays their cash into the bank. Recorded by whoever handed it over, confirmed by someone
 * else. The id is made on the phone, so a hand-over recorded with no network is saved once.
 */
export const HANDOVER_FROM = ["collector", "treasurer"] as const;
export type HandoverFrom = (typeof HANDOVER_FROM)[number];
export const HANDOVER_TO = ["treasurer", "bank"] as const;
export type HandoverTo = (typeof HANDOVER_TO)[number];
export const HANDOVER_STATUSES = ["reported", "confirmed", "rejected", "reversed"] as const;
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number];

export const coopHandoverCreateSchema = z
  .object({
    id: z.string().uuid(),
    from: z.enum(HANDOVER_FROM),
    to: z.enum(HANDOVER_TO),
    amountMinor: positiveMinor,
    handedOn: day,
    reference: optionalText(80),
    note: optionalText(200),
    evidenceId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((value) => value.from === "collector" || value.to === "bank", { message: "The treasurer's cash goes to the bank.", path: ["to"] });
export type CoopHandoverCreate = z.infer<typeof coopHandoverCreateSchema>;
export const coopHandoverConfirmSchema = z.object({}).strict();
export const coopHandoverRejectSchema = z.object({ reason }).strict();
export const coopHandoverReverseSchema = z.object({ reason: reason.optional() }).strict();

/** Where a person hands money over from, by their role in the group: a collector's own cash, or the treasurer's. */
export function handoverFromFor(role: string): HandoverFrom | null {
  if (role === "collector") return "collector";
  if (role === "treasurer" || role === "owner") return "treasurer";
  return null;
}
