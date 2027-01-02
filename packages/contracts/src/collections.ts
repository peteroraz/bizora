import { z } from "zod";

/**
 * My Books collections (ADR-143): money a book's owner collects from a list of people, such as rent from tenants, monthly
 * dues from members, or a one-off levy. A list is kept in the book and used again. A collection expects a fixed
 * amount from each person, or any amount. Each payment is an ordinary Money in record linked to the person's
 * line, so totals, reports, corrections, proof and the offline outbox work as for any record.
 */
export const COLLECTION_REPEATS = ["once", "monthly", "yearly"] as const;
export type CollectionRepeat = (typeof COLLECTION_REPEATS)[number];

/** Paid: the full amount, or anything for an open amount. Part paid: some of a fixed amount. */
export const COLLECTION_STATES = ["paid", "part", "not_paid"] as const;
export type CollectionState = (typeof COLLECTION_STATES)[number];

export const BOOK_LIST_MAX_PEOPLE = 1000;
export const BOOK_LISTS_MAX = 50;
export const BOOK_COLLECTIONS_MAX = 100;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-01-02.");
const name = (max: number, message: string) => z.string().trim().min(1, message).max(max);
const minor = z.string().regex(/^[1-9]\d{0,14}$/, "Enter an amount more than 0.");

export const bookListCreateSchema = z.object({ name: name(80, "Give the list a name.") }).strict();
export const bookListRenameSchema = z.object({ name: name(80, "Give the list a name.") }).strict();
/** People already in the book, by id, or lines pasted from WhatsApp or a note ("Ada Obi 0803…"). */
export const bookListAddSchema = z
  .object({
    personIds: z.array(z.string().uuid()).max(BOOK_LIST_MAX_PEOPLE).optional(),
    text: z.string().max(60_000).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict()
  .refine((value) => (value.personIds?.length ?? 0) > 0 || Boolean(value.text?.trim()), { message: "Choose people or paste a list.", path: ["text"] });

export const bookCollectionCreateSchema = z
  .object({
    id: z.string().uuid(),
    listId: z.string().uuid(),
    name: name(80, "Give the collection a name."),
    /** Each person's amount; none means any amount is welcome. */
    amountMinor: minor.nullable(),
    repeat: z.enum(COLLECTION_REPEATS),
    startsOn: day,
    categoryId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type BookCollectionCreate = z.infer<typeof bookCollectionCreateSchema>;

/** A different amount for one person in one round (a bigger flat, a member who pays half). */
export const bookCollectionDueSchema = z.object({ amountMinor: minor.nullable() }).strict();
export const bookCollectionCloseSchema = z.object({}).strict();

export type BookListView = { id: string; name: string; people: number; createdAt: string };
export type BookListPerson = { personId: string; name: string; phone: string | null };

export type CollectionDueView = {
  id: string;
  personId: string;
  name: string;
  phone: string | null;
  /** Null for an open amount. */
  expectedMinor: string | null;
  paidMinor: string;
  leftMinor: string | null;
  state: CollectionState;
  /** The Money in records paying it, newest first. */
  payments: { entryId: string; amountMinor: string; occurredAt: string; hasProof: boolean }[];
};

export type CollectionPeriodView = {
  id: string;
  startsOn: string;
  endsOn: string | null;
  /** Totals for this round. */
  expectedMinor: string | null;
  collectedMinor: string;
  counts: Record<CollectionState, number>;
};

export type BookCollectionView = {
  id: string;
  name: string;
  listId: string;
  listName: string;
  amountMinor: string | null;
  repeat: CollectionRepeat;
  startsOn: string;
  categoryId: string | null;
  closed: boolean;
  /** The round now (or the only one), with its totals. */
  current: CollectionPeriodView | null;
};

/** The first day of the round that holds `on`, for a collection starting on `startsOn`. */
export function periodStart(repeat: CollectionRepeat, startsOn: string, on: string): string | null {
  if (on < startsOn) return null;
  if (repeat === "once") return startsOn;
  const [sy, sm, sd] = startsOn.split("-").map(Number) as [number, number, number];
  const [oy, om, od] = on.split("-").map(Number) as [number, number, number];
  if (repeat === "yearly") {
    const year = oy - (om < sm || (om === sm && od < sd) ? 1 : 0);
    return anniversary(year, sm, sd);
  }
  let months = (oy - sy) * 12 + (om - sm);
  if (od < Math.min(sd, daysIn(oy, om))) months -= 1;
  return monthsAfter(sy, sm, sd, months);
}

/** The first day of the round after the one starting on `start`. */
export function nextPeriodStart(repeat: CollectionRepeat, startsOn: string, start: string): string | null {
  if (repeat === "once") return null;
  const [sy, sm, sd] = startsOn.split("-").map(Number) as [number, number, number];
  const [y, m] = start.split("-").map(Number) as [number, number];
  if (repeat === "yearly") return anniversary(y + 1, sm, sd);
  return monthsAfter(sy, sm, sd, (y - sy) * 12 + (m - sm) + 1);
}

/** The last day of a round: the day before the next one starts; none for a one-off collection. */
export function periodEnd(repeat: CollectionRepeat, startsOn: string, start: string): string | null {
  const next = nextPeriodStart(repeat, startsOn, start);
  if (!next) return null;
  const date = new Date(`${next}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function daysIn(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
function iso(year: number, month: number, day: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** The start day in a given year; 29 February falls on 28 February in other years. */
function anniversary(year: number, month: number, day: number) {
  return iso(year, month, Math.min(day, daysIn(year, month)));
}
/** `count` months after the start, on the start's day, or the month's last day when it is shorter (31 Jan → 28 Feb). */
function monthsAfter(year: number, month: number, day: number, count: number) {
  const index = year * 12 + (month - 1) + count;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return iso(y, m, Math.min(day, daysIn(y, m)));
}

/** What a person's line says, from what they owe and what they paid. */
export function collectionState(expectedMinor: bigint | null, paidMinor: bigint): CollectionState {
  if (paidMinor <= 0n) return "not_paid";
  if (expectedMinor === null || paidMinor >= expectedMinor) return "paid";
  return "part";
}
