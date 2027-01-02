import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  BOOK_ENTRY_MAX_RECEIPTS,
  BOOK_REPAY_SETTLES,
  bookEntryProofSchema,
  bookEntriesQuerySchema,
  bookEntryCorrectSchema,
  bookEntryDirection,
  bookEntryMoveSchema,
  bookEntrySchema,
  type BookEntryInput,
  type BookEntryKind,
  spacePermissionsFor,
} from "@bizora/contracts";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { paidOnDues } from "./collection-sums.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { bookCategories, bookEntries, bookPeople, confirmationRequests, evidenceExtractions, evidenceFiles, evidenceLinks, spaceMembers, spaces } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn, SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";

type EntryRow = typeof bookEntries.$inferSelect;
type BookLink = { bookId: string; bookName: string | null };
type Totals = { moneyIn: string; moneyOut: string; difference: string; owedToYou: string; youOwe: string };

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) ? result : (result as { rows: T[] }).rows) as T[];

/** A record is live when it neither cancels another nor has been cancelled. Only live records count. */
const LIVE = sql`e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_entry_id = e.id)`;

/** The same record sent again must be the same record: everything that defines it, in a fixed order. */
function requestHash(input: BookEntryInput, extra: Record<string, string | null> = {}) {
  const fields = {
    kind: input.kind,
    amountMinor: input.amountMinor,
    occurredAt: new Date(input.occurredAt).toISOString(),
    personId: input.personId ?? null,
    personName: input.personName?.trim().toLowerCase() ?? null,
    categoryId: input.categoryId ?? null,
    note: input.note?.trim() || null,
    reference: input.reference?.trim() || null,
    dueOn: input.dueOn ?? null,
    settlesEntryId: input.settlesEntryId ?? null,
    evidenceIds: [...(input.evidenceIds ?? [])].sort(),
    // Only when given, so records saved before collections (ADR-143) keep the same fingerprint.
    ...(input.collectionDueId ? { collectionDueId: input.collectionDueId } : {}),
    ...extra,
  };
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

const cancelHash = (entryId: string, action: string, extra = "") => createHash("sha256").update(`${action}:${entryId}:${extra}`).digest("hex");

/** Records before 2000 are typing mistakes (a year like 0026 or 1926). */
const EARLIEST_DAY_MS = Date.UTC(2000, 0, 1);

const conflict = () => new ApiError("CONFLICT", "That record id was already used for a different record.", 409);
const alreadyDone = () => new ApiError("ALREADY_CORRECTED", "This record was already corrected, removed or moved.", 409);

/** An id used in another book is invisible here, so the database's own unique key has the last word. */
async function idsMustBeNew<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") throw conflict();
    throw error;
  }
}

const encodeCursor = (row: { occurredAt: Date; id: string }) => Buffer.from(`${row.occurredAt.toISOString()}|${row.id}`).toString("base64url");
function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError("VALIDATION_FAILED", "That page link is not valid.", 400);
  return { at: new Date(at), id };
}

/**
 * My Books records (ADR-114). A record is never changed or deleted. Correcting, removing and moving add a cancelling
 * record that points at the old one; totals leave both out. Everything runs inside the book's space (ADR-107).
 */
@Injectable()
export class BookEntriesService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
  ) {}

  /** Adds a record. Sending the same id again returns the first one; a different record with that id is refused. */
  async create(space: SpaceContext, raw: unknown) {
    this.assertOpenBook(space);
    const input = bookEntrySchema.parse(raw ?? {});
    const hash = requestHash(input);
    const existing = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, input.id, hash));
    if (existing) return { entry: await this.view(space, existing), replayed: true };

    // Limits count new records only; corrections and moves never stop because of them.
    const plan = await this.entitlements.myBooksPlan(space.userId);
    const perPerson = await this.entitlements.consumeDaily({ scope: "user", scopeId: space.userId, counter: "records_per_day", limit: plan.limits.records_per_day ?? 200, timeZone: space.timeZone });
    const counted: Parameters<SpaceEntitlementsService["giveBack"]>[0][] = [{ scope: "user", scopeId: space.userId, counter: "records_per_day", day: perPerson.day }];
    let id: string;
    try {
      const perBook = await this.entitlements.consumeDaily({ scope: "space", scopeId: space.spaceId, counter: "records_per_book_per_day", limit: plan.limits.records_per_book_per_day ?? 100, timeZone: space.timeZone });
      counted.push({ scope: "space", scopeId: space.spaceId, counter: "records_per_book_per_day", day: perBook.day });
      id = await idsMustBeNew(
        this.spaceDb.run(space.spaceId, async (tx) => {
          const again = await this.sameRequest(tx, input.id, hash);
          if (again) return again.id;
          return this.insertEntry(tx, space, input, hash, {});
        }),
      );
    } catch (error) {
      // A record the book refused (or a limit reached) doesn't use up the day's records.
      for (const used of counted) await this.entitlements.giveBack(used).catch(() => undefined);
      // The same record sent twice at once (a retry on a weak network): the other request saved it first. That is
      // the same record, not a refusal, or the phone would mark a saved record as refused.
      if (error instanceof ApiError && error.code === "CONFLICT") {
        const saved = await this.spaceDb.run(space.spaceId, (tx) => this.sameRequest(tx, input.id, hash));
        if (saved) return { entry: await this.view(space, saved), replayed: true };
      }
      throw error;
    }
    await this.spaces.record(space, space.spaceId, "book.entry.created", "book_entry", id, { kind: input.kind, amountMinor: input.amountMinor });
    return { entry: await this.view(space, await this.load(space, id)), replayed: false };
  }

  /** Corrects a record (a cancelling record plus the corrected one) or, with no replacement, removes it. */
  async correct(space: SpaceContext, entryId: string, raw: unknown) {
    return this.onceMoreIfClashed(() => this.correctOnce(space, entryId, raw));
  }

  private async correctOnce(space: SpaceContext, entryId: string, raw: unknown) {
    this.assertOpenBook(space);
    const input = bookEntryCorrectSchema.parse(raw ?? {});
    const reason = input.reason ? plainText(input.reason, 200) || null : null;
    const result = await idsMustBeNew(
      this.spaceDb.run(space.spaceId, async (tx) => {
        const original = await this.entryIn(tx, space, entryId);
        if (original.reversesEntryId) throw new ApiError("VALIDATION_FAILED", "This record cancels another one and can't be corrected.", 400);
        const done = await this.cancelledBy(tx, original.id);
        if (done) {
          if (done.id === input.id && !done.movedToEntryId) return { cancelId: done.id, replacementId: await this.replacementOf(tx, original.id), replayed: true };
          throw alreadyDone();
        }
        this.assertMayCorrect(space, original);
        await this.assertNothingSettles(tx, original);
        await this.insertCancel(tx, space, original, input.id, { reason, action: input.replacement ? "correct" : "remove" });
        let replacementId: string | null = null;
        if (input.replacement) {
          if (input.replacement.id === input.id) throw new ApiError("VALIDATION_FAILED", "The corrected record needs its own id.", 400);
          replacementId = await this.insertEntry(tx, space, input.replacement, requestHash(input.replacement, { replaces: original.id }), {
            replacesEntryId: original.id,
            // A corrected collection payment keeps paying the same person's line, while it is still money in from them.
            carriesDueId: original.collectionDueId,
          });
        }
        return { cancelId: input.id, replacementId, replayed: false };
      }),
    );
    if (!result.replayed) {
      await this.spaces.record(space, space.spaceId, result.replacementId ? "book.entry.corrected" : "book.entry.removed", "book_entry", entryId, { cancelId: result.cancelId, replacementId: result.replacementId, reason });
    }
    return {
      entry: await this.view(space, await this.load(space, entryId)),
      replacement: result.replacementId ? await this.view(space, await this.load(space, result.replacementId)) : null,
    };
  }

  /**
   * Moves money in or out to another of the person's books in the same money. One transaction: the record is
   * cancelled in this book and added to the other, each under its own book's row-level security.
   */
  async move(space: SpaceContext, entryId: string, raw: unknown) {
    return this.onceMoreIfClashed(() => this.moveOnce(space, entryId, raw));
  }

  /**
   * The same correction or move sent twice at once: the second clashes on the first one's ids. Tried once more, it
   * finds the first one done with the same ids and answers as a repeat.
   */
  private async onceMoreIfClashed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONFLICT") return work();
      throw error;
    }
  }

  private async moveOnce(space: SpaceContext, entryId: string, raw: unknown) {
    this.assertOpenBook(space);
    const input = bookEntryMoveSchema.parse(raw ?? {});
    if (!space.permissions.includes("book.correct")) throw new ApiError("SPACE_FORBIDDEN", "Only the book's owner and editors can move records.", 403);
    if (input.toBookId === space.spaceId) throw new ApiError("VALIDATION_FAILED", "Choose a different book.", 400);
    if (input.id === input.newId) throw new ApiError("VALIDATION_FAILED", "The moved record needs its own id.", 400);
    const target = await this.targetBook(space.userId, input.toBookId);
    if (target.currency !== space.currency) throw new ApiError("VALIDATION_FAILED", `That book is in ${target.currency}. A record can only move to a book in ${space.currency}.`, 400);

    const replayed = await idsMustBeNew(
      this.spaceDb.run(space.spaceId, async (tx) => {
        const original = await this.entryIn(tx, space, entryId);
        if (original.reversesEntryId) throw new ApiError("VALIDATION_FAILED", "This record cancels another one and can't be moved.", 400);
        if (original.kind !== "in" && original.kind !== "out") throw new ApiError("VALIDATION_FAILED", "Only money in and money out can be moved. Lending and paying back stay in their book.", 400);
        const done = await this.cancelledBy(tx, original.id);
        if (done) {
          if (done.id === input.id && done.movedToEntryId === input.newId) return true;
          throw alreadyDone();
        }
        const [person] = original.personId ? await tx.select({ name: bookPeople.name }).from(bookPeople).where(eq(bookPeople.id, original.personId)).limit(1) : [];
        const [category] = original.categoryId ? await tx.select({ name: bookCategories.name }).from(bookCategories).where(eq(bookCategories.id, original.categoryId)).limit(1) : [];
        const receipts = await tx
          .select({ sha256: evidenceFiles.sha256, contentType: evidenceFiles.contentType, bytes: evidenceFiles.bytes, originalName: evidenceFiles.originalName, objectName: evidenceFiles.objectName })
          .from(evidenceLinks)
          .innerJoin(evidenceFiles, eq(evidenceFiles.id, evidenceLinks.evidenceId))
          .where(and(eq(evidenceLinks.spaceId, space.spaceId), eq(evidenceLinks.entityType, "book_entry"), eq(evidenceLinks.entityId, original.id)));
        await this.insertCancel(tx, space, original, input.id, { reason: null, action: "move", movedTo: { spaceId: target.spaceId, entryId: input.newId } });

        // From here on, inside the other book.
        await tx.execute(sql`SELECT set_config('app.space_id', ${target.spaceId}, true)`);
        const personId = person ? await this.personNamed(tx, target.spaceId, person.name) : null;
        const direction = bookEntryDirection(original.kind);
        const [sameCategory] = category
          ? await tx
              .select({ id: bookCategories.id })
              .from(bookCategories)
              .where(and(eq(bookCategories.spaceId, target.spaceId), sql`lower(${bookCategories.name}) = lower(${category.name})`, eq(bookCategories.archived, false), inArray(bookCategories.direction, [direction, "both"])))
              .limit(1)
          : [];
        await tx.insert(bookEntries).values({
          id: input.newId,
          spaceId: target.spaceId,
          kind: original.kind,
          amountMinor: original.amountMinor,
          currency: original.currency,
          occurredAt: original.occurredAt,
          personId,
          categoryId: sameCategory?.id ?? null,
          note: original.note,
          reference: original.reference,
          movedFromSpaceId: space.spaceId,
          movedFromEntryId: original.id,
          source: "moved",
          requestSha256: cancelHash(original.id, "moved-in", space.spaceId),
          createdByUserId: space.userId,
        });
        // Receipts go with the record: the other book gets its own row for the same unchanged file (ADR-116).
        for (const receipt of receipts) {
          await tx
            .insert(evidenceFiles)
            .values({ id: newId(), spaceId: target.spaceId, ...receipt, uploadedByUserId: space.userId })
            .onConflictDoNothing({ target: [evidenceFiles.spaceId, evidenceFiles.sha256] });
          const [there] = await tx.select({ id: evidenceFiles.id }).from(evidenceFiles).where(and(eq(evidenceFiles.spaceId, target.spaceId), eq(evidenceFiles.sha256, receipt.sha256))).limit(1);
          if (there) await tx.insert(evidenceLinks).values({ evidenceId: there.id, spaceId: target.spaceId, entityType: "book_entry", entityId: input.newId }).onConflictDoNothing();
        }
        return false;
      }),
    );
    if (!replayed) {
      await this.spaces.record(space, space.spaceId, "book.entry.moved", "book_entry", entryId, { toBookId: target.spaceId, newId: input.newId });
      await this.spaces.record(space, target.spaceId, "book.entry.moved_in", "book_entry", input.newId, { fromBookId: space.spaceId, fromEntryId: entryId });
    }
    return { entry: await this.view(space, await this.load(space, entryId)), movedTo: { bookId: target.spaceId, bookName: target.name, entryId: input.newId } };
  }

  /**
   * Adds proof (receipts, invoices, photos already uploaded to this book) to a record that stands. The record's money
   * never changes; only links to unchanged files are added (ADR-118). The person who added the record can add proof
   * at any time; owners and editors to any record.
   */
  async addProof(space: SpaceContext, entryId: string, raw: unknown) {
    this.assertOpenBook(space);
    const input = bookEntryProofSchema.parse(raw ?? {});
    const added = await this.spaceDb.run(space.spaceId, async (tx) => {
      const entry = await this.entryIn(tx, space, entryId);
      if (entry.reversesEntryId || (await this.cancelledBy(tx, entry.id))) throw new ApiError("VALIDATION_FAILED", "This record was corrected, removed or moved. Add proof to the record that stands now.", 400);
      if (!space.permissions.includes("book.correct") && entry.createdByUserId !== space.userId) throw new ApiError("SPACE_FORBIDDEN", "Only the person who added this record, or the book's owner, can add proof to it.", 403);
      const existing = (await tx.select({ evidenceId: evidenceLinks.evidenceId }).from(evidenceLinks).where(and(eq(evidenceLinks.spaceId, space.spaceId), eq(evidenceLinks.entityType, "book_entry"), eq(evidenceLinks.entityId, entry.id)))).map((row) => row.evidenceId);
      const fresh = [...new Set(input.evidenceIds)].filter((id) => !existing.includes(id));
      if (existing.length + fresh.length > BOOK_ENTRY_MAX_RECEIPTS) throw new ApiError("VALIDATION_FAILED", `A record can have at most ${BOOK_ENTRY_MAX_RECEIPTS} pieces of proof.`, 400, [{ field: "evidenceIds", message: "Too many." }]);
      if (fresh.length === 0) return [];
      await this.checkReceipts(tx, space, fresh, input.allowRepeatReceipt === true);
      await tx.insert(evidenceLinks).values(fresh.map((evidenceId) => ({ evidenceId, spaceId: space.spaceId, entityType: "book_entry", entityId: entry.id })));
      return fresh;
    });
    if (added.length) await this.spaces.record(space, space.spaceId, "book.entry.proof_added", "book_entry", entryId, { evidenceIds: added });
    return { entry: await this.view(space, await this.load(space, entryId)) };
  }

  /** A book's records, newest first, cancelling records left out. Cancelled ones say what happened to them. */
  async list(space: SpaceContext, rawQuery: unknown) {
    this.assertBook(space);
    const query = bookEntriesQuerySchema.parse(rawQuery ?? {});
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    const from = query.from ? sql`AND e.occurred_at >= ((${query.from}::date)::timestamp AT TIME ZONE ${space.timeZone})` : sql``;
    const to = query.to ? sql`AND e.occurred_at < ((${query.to}::date + 1)::timestamp AT TIME ZONE ${space.timeZone})` : sql``;
    const like = query.q ? `%${query.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%` : null;
    const page = await this.spaceDb.run(space.spaceId, async (tx) => {
      const ids = rowsOf<{ id: string }>(
        await tx.execute(sql`
          SELECT e.id FROM book_entries e LEFT JOIN book_people p ON p.id = e.person_id
          WHERE e.space_id = ${space.spaceId} AND e.reverses_entry_id IS NULL
          ${query.kind ? sql`AND e.kind = ${query.kind}` : sql``}
          ${query.personId ? sql`AND e.person_id = ${query.personId}` : sql``}
          ${query.categoryId ? sql`AND e.category_id = ${query.categoryId}` : sql``}
          ${from} ${to}
          ${like ? sql`AND (e.note ILIKE ${like} OR e.reference ILIKE ${like} OR p.name ILIKE ${like})` : sql``}
          ${after ? sql`AND (e.occurred_at, e.id) < (${after.at.toISOString()}::timestamptz, ${after.id}::uuid)` : sql``}
          ORDER BY e.occurred_at DESC, e.id DESC
          LIMIT ${query.limit + 1}`),
      ).map((row) => row.id);
      const shown = ids.slice(0, query.limit);
      const rows = shown.length ? await tx.select().from(bookEntries).where(inArray(bookEntries.id, shown)) : [];
      const ordered = shown.map((id) => rows.find((row) => row.id === id)).filter((row): row is EntryRow => Boolean(row));
      const last = ordered.at(-1);
      return { items: await this.views(tx, space, ordered), nextCursor: ids.length > query.limit && last ? encodeCursor(last) : null };
    });
    return { ...page, items: await this.named(space, page.items) };
  }

  /** One record with its story: what cancelled it, what replaced it, what it replaced, and what was paid back on it. */
  async get(space: SpaceContext, entryId: string) {
    this.assertBook(space);
    const story = await this.spaceDb.run(space.spaceId, async (tx) => {
      const entry = await this.entryIn(tx, space, entryId);
      if (entry.reversesEntryId) throw new ApiError("NOT_FOUND", "That record was not found in this book.", 404);
      const replaced = entry.replacesEntryId ? await this.entryIn(tx, space, entry.replacesEntryId) : null;
      const settled = entry.settlesEntryId ? await this.entryIn(tx, space, entry.settlesEntryId) : null;
      const repayments =
        entry.kind === "lend" || entry.kind === "borrow"
          ? await tx
              .select()
              .from(bookEntries)
              .where(and(eq(bookEntries.spaceId, space.spaceId), eq(bookEntries.settlesEntryId, entry.id), sql`${bookEntries.reversesEntryId} IS NULL`))
              .orderBy(bookEntries.occurredAt, bookEntries.createdAt)
          : [];
      const [view] = await this.views(tx, space, [entry]);
      return {
        entry: view!,
        replaced: replaced ? ((await this.views(tx, space, [replaced]))[0] ?? null) : null,
        settles: settled ? ((await this.views(tx, space, [settled]))[0] ?? null) : null,
        repayments: await this.views(tx, space, repayments),
        canCorrect: this.mayCorrect(space, entry),
        canMove: space.status === "active" && space.permissions.includes("book.correct") && (entry.kind === "in" || entry.kind === "out"),
        // Proof can be added to a record that stands by the person who added it, or by owners and editors (ADR-118).
        canAddProof: space.status === "active" && view!.state === "live" && (space.permissions.includes("book.correct") || entry.createdByUserId === space.userId),
      };
    });
    const [entry] = await this.named(space, [story.entry]);
    return { ...story, entry: entry! };
  }

  /** What is still owed in a book: lends and borrows with money not yet paid back, oldest first. */
  async owed(space: SpaceContext) {
    this.assertBook(space);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await tx
        .select()
        .from(bookEntries)
        .where(and(eq(bookEntries.spaceId, space.spaceId), inArray(bookEntries.kind, ["lend", "borrow"]), sql`${bookEntries.reversesEntryId} IS NULL`))
        .orderBy(bookEntries.occurredAt, bookEntries.createdAt, bookEntries.id);
      const items = await this.views(tx, space, rows);
      return { items: items.filter((item) => item.state === "live" && item.outstandingMinor !== null && BigInt(item.outstandingMinor) > 0n) };
    });
  }

  /** The book's totals, from live records only. Never stored; always worked out. */
  async totals(tx: DbExecutor, spaceId: string): Promise<Totals> {
    const sums = rowsOf<{ kind: BookEntryKind; total: string }>(await tx.execute(sql`SELECT e.kind, sum(e.amount_minor)::text AS total FROM book_entries e WHERE e.space_id = ${spaceId} AND ${LIVE} GROUP BY e.kind`));
    const of = (kind: BookEntryKind) => BigInt(sums.find((row) => row.kind === kind)?.total ?? "0");
    const moneyIn = of("in");
    const moneyOut = of("out");
    return {
      moneyIn: moneyIn.toString(),
      moneyOut: moneyOut.toString(),
      difference: (moneyIn - moneyOut).toString(),
      owedToYou: (of("lend") - of("repay_in")).toString(),
      youOwe: (of("borrow") - of("repay_out")).toString(),
    };
  }

  /** How many records a book holds, cancelled ones included: a book with any can't be deleted. */
  async countIn(tx: DbExecutor, spaceId: string) {
    const [row] = rowsOf<{ n: string }>(await tx.execute(sql`SELECT count(*)::text AS n FROM book_entries WHERE space_id = ${spaceId}`));
    return Number(row?.n ?? 0);
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async insertEntry(tx: DbExecutor, space: SpaceContext, input: BookEntryInput, hash: string, links: { replacesEntryId?: string; carriesDueId?: string | null }) {
    const taken = await tx.select({ id: bookEntries.id }).from(bookEntries).where(eq(bookEntries.id, input.id)).limit(1);
    if (taken.length) throw conflict();
    const direction = bookEntryDirection(input.kind);
    let personId: string | null = null;
    let categoryId: string | null = null;
    let settlesEntryId: string | null = null;

    if (input.kind === "repay_in" || input.kind === "repay_out") {
      const [owed] = await tx.select().from(bookEntries).where(and(eq(bookEntries.id, input.settlesEntryId!), eq(bookEntries.spaceId, space.spaceId))).limit(1);
      if (!owed || owed.reversesEntryId) throw new ApiError("VALIDATION_FAILED", "What is being paid back was not found in this book.", 400, [{ field: "settlesEntryId", message: "Not found." }]);
      if (owed.kind !== BOOK_REPAY_SETTLES[input.kind]) {
        throw new ApiError("VALIDATION_FAILED", input.kind === "repay_in" ? "Money paid back to you must settle money you lent." : "Money you pay back must settle money you borrowed.", 400, [{ field: "settlesEntryId", message: "Wrong kind." }]);
      }
      // One payback or cancellation at a time per loan, so two paybacks sent together can't pay back more than is owed.
      await this.lockLoan(tx, owed.id);
      if (await this.cancelledBy(tx, owed.id)) throw new ApiError("VALIDATION_FAILED", "That lending or borrowing was cancelled.", 400, [{ field: "settlesEntryId", message: "Cancelled." }]);
      const left = await this.outstanding(tx, owed);
      if (BigInt(input.amountMinor) > left) throw new ApiError("VALIDATION_FAILED", `Only ${left.toString()} is still owed on that.`, 400, [{ field: "amountMinor", message: `At most ${left.toString()}.` }]);
      settlesEntryId = owed.id;
      personId = owed.personId;
    } else if (input.personId) {
      const [person] = await tx.select({ id: bookPeople.id }).from(bookPeople).where(and(eq(bookPeople.id, input.personId), eq(bookPeople.spaceId, space.spaceId))).limit(1);
      if (!person) throw new ApiError("VALIDATION_FAILED", "That person is not in this book.", 400, [{ field: "personId", message: "Not found." }]);
      personId = person.id;
    } else if (input.personName) {
      personId = await this.personNamed(tx, space.spaceId, input.personName);
    }

    const collectionDueId = await this.collectionLine(tx, space, input, personId, links.carriesDueId ?? null);
    if (collectionDueId && !personId) personId = collectionDueId.personId;

    if (input.categoryId) {
      const [category] = await tx
        .select({ id: bookCategories.id, direction: bookCategories.direction, archived: bookCategories.archived })
        .from(bookCategories)
        .where(and(eq(bookCategories.id, input.categoryId), eq(bookCategories.spaceId, space.spaceId)))
        .limit(1);
      if (!category || category.archived) throw new ApiError("VALIDATION_FAILED", "That category is not in this book.", 400, [{ field: "categoryId", message: "Not found." }]);
      if (category.direction !== "both" && category.direction !== direction) {
        throw new ApiError("VALIDATION_FAILED", direction === "in" ? "That category is for money going out." : "That category is for money coming in.", 400, [{ field: "categoryId", message: "Wrong direction." }]);
      }
      categoryId = category.id;
    }

    const occurredAt = new Date(input.occurredAt);
    if (occurredAt.getTime() > Date.now() + 10 * 60_000) throw new ApiError("VALIDATION_FAILED", "The date can't be in the future.", 400, [{ field: "occurredAt", message: "In the future." }]);
    if (occurredAt.getTime() < EARLIEST_DAY_MS) throw new ApiError("VALIDATION_FAILED", "Check the date: it is before the year 2000.", 400, [{ field: "occurredAt", message: "Too early." }]);
    if (input.dueOn && input.dueOn < dayIn(space.timeZone, occurredAt)) {
      throw new ApiError("VALIDATION_FAILED", "The day it's due can't be before the day of the record.", 400, [{ field: "dueOn", message: "Before the record." }]);
    }
    const evidenceIds = [...new Set(input.evidenceIds ?? [])];
    if (evidenceIds.length) await this.checkReceipts(tx, space, evidenceIds, input.allowRepeatReceipt === true);
    const source = input.readingId ? await this.sourceOf(tx, space, input.readingId) : "typed";
    await tx.insert(bookEntries).values({
      id: input.id,
      source,
      spaceId: space.spaceId,
      kind: input.kind,
      amountMinor: BigInt(input.amountMinor),
      currency: space.currency,
      occurredAt,
      personId,
      categoryId,
      note: input.note ? plainText(input.note, 300) || null : null,
      reference: input.reference ? plainText(input.reference, 80) || null : null,
      dueOn: input.dueOn ?? null,
      settlesEntryId,
      replacesEntryId: links.replacesEntryId ?? null,
      collectionDueId: collectionDueId?.id ?? null,
      requestSha256: hash,
      createdByUserId: space.userId,
    });
    if (evidenceIds.length) await tx.insert(evidenceLinks).values(evidenceIds.map((evidenceId) => ({ evidenceId, spaceId: space.spaceId, entityType: "book_entry", entityId: input.id })));
    if (input.readingId) await this.keepAccepted(tx, space, input.readingId, { kind: input.kind, amountMinor: input.amountMinor, occurredAt: occurredAt.toISOString(), personName: input.personName ?? null, categoryId, note: input.note ?? null, reference: input.reference ?? null });
    return input.id;
  }

  /**
   * ADR-143: the collection line a Money in pays. It must be this book's, still open, the same person, and never more
   * than is left of a fixed amount; the line is held while checking, so two payments at once can't both fit. A
   * correction keeps the line it had while it is still money in from the same person.
   */
  private async collectionLine(tx: DbExecutor, space: SpaceContext, input: BookEntryInput, personId: string | null, carried: string | null) {
    const asked = input.collectionDueId ?? null;
    const dueId = asked ?? carried;
    if (!dueId) return null;
    const refuse = (message: string) => {
      if (!asked) return null;
      throw new ApiError("VALIDATION_FAILED", message, 400, [{ field: "collectionDueId", message }]);
    };
    if (input.kind !== "in") return refuse("A collection is paid with money in.");
    const rows = rowsOf<{ id: string; person_id: string; amount_minor: string | null; closed: boolean }>(
      await tx.execute(sql`
        SELECT d.id, d.person_id, d.amount_minor::text AS amount_minor, (c.closed_at IS NOT NULL) AS closed
        FROM book_collection_dues d JOIN book_collection_periods p ON p.id = d.period_id JOIN book_collections c ON c.id = p.collection_id
        WHERE d.id = ${dueId}::uuid AND d.space_id = ${space.spaceId}::uuid FOR UPDATE OF d`),
    );
    const due = rows[0];
    if (!due) return refuse("That collection line is not in this book.");
    if (personId && personId !== due.person_id) return refuse("That payment is from someone else on the list.");
    if (due.closed && asked) refuse("That collection is closed.");
    if (due.amount_minor !== null) {
      const paid = (await paidOnDues(tx, [due.id])).get(due.id) ?? 0n;
      const left = BigInt(due.amount_minor) - paid;
      if (BigInt(input.amountMinor) > left) {
        if (left <= 0n) return refuse("They have already paid all of it.");
        return refuse(`Only ${left.toString()} is left for them to pay.`);
      }
    }
    return { id: due.id, personId: due.person_id };
  }

  /**
   * Receipts must be this book's own uploads. A receipt already on another live record in the book is refused unless
   * the person saw that and chose to add it anyway (ADR-116).
   */
  private async checkReceipts(tx: DbExecutor, space: SpaceContext, evidenceIds: string[], allowRepeat: boolean) {
    const files = await tx
      .select({ id: evidenceFiles.id })
      .from(evidenceFiles)
      .where(and(eq(evidenceFiles.spaceId, space.spaceId), inArray(evidenceFiles.id, evidenceIds), isNull(evidenceFiles.deletedAt)));
    if (files.length !== evidenceIds.length) throw new ApiError("VALIDATION_FAILED", "That receipt is not in this book. Upload it again.", 400, [{ field: "evidenceIds", message: "Not found." }]);
    if (allowRepeat) return;
    const [used] = rowsOf<{ occurred_at: string | Date }>(
      await tx.execute(sql`
        SELECT e.occurred_at FROM evidence_links l JOIN book_entries e ON e.id = l.entity_id
        WHERE l.space_id = ${space.spaceId} AND l.entity_type = 'book_entry' AND l.evidence_id IN (${sql.join(evidenceIds.map((id) => sql`${id}::uuid`), sql`, `)}) AND ${LIVE}
        ORDER BY e.occurred_at DESC LIMIT 1`),
    );
    if (used) {
      const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: space.timeZone }).format(new Date(used.occurred_at));
      throw new ApiError("RECEIPT_REPEATED", `This receipt is already on a record from ${day}. Add anyway?`, 409, [{ field: "evidenceIds", message: day }]);
    }
  }

  /**
   * How the record was filled: from a receipt or a spoken record, when it was saved from this person's own reading in
   * this book; otherwise typed. Proof attached to a typed record doesn't make it a receipt record.
   */
  private async sourceOf(tx: DbExecutor, space: SpaceContext, readingId: string): Promise<"typed" | "receipt" | "voice" | "file"> {
    const [reading] = await tx
      .select({ target: evidenceExtractions.target })
      .from(evidenceExtractions)
      .where(and(eq(evidenceExtractions.id, readingId), eq(evidenceExtractions.spaceId, space.spaceId), eq(evidenceExtractions.createdByUserId, space.userId)))
      .limit(1);
    if (reading?.target === "money_records_file") return "file";
    return reading?.target === "money_record_voice" ? "voice" : reading?.target === "transfer_receipt" ? "receipt" : "typed";
  }

  /** Keeps what the person saved next to what was read, so reading accuracy can be measured. Once per reading. */
  private async keepAccepted(tx: DbExecutor, space: SpaceContext, readingId: string, accepted: Record<string, string | null>) {
    await tx
      .update(evidenceExtractions)
      .set({ acceptedFields: accepted })
      .where(and(eq(evidenceExtractions.id, readingId), eq(evidenceExtractions.spaceId, space.spaceId), eq(evidenceExtractions.createdByUserId, space.userId), isNull(evidenceExtractions.acceptedFields)));
  }

  /** The cancelling record: a mirror of the original, pointing at it, so the pair drops out of every total. */
  private async insertCancel(tx: DbExecutor, space: SpaceContext, original: EntryRow, id: string, how: { reason: string | null; action: string; movedTo?: { spaceId: string; entryId: string } }) {
    const taken = await tx.select({ id: bookEntries.id }).from(bookEntries).where(eq(bookEntries.id, id)).limit(1);
    if (taken.length) throw conflict();
    await tx.insert(bookEntries).values({
      id,
      spaceId: space.spaceId,
      kind: original.kind,
      amountMinor: original.amountMinor,
      currency: original.currency,
      occurredAt: original.occurredAt,
      personId: original.personId,
      categoryId: original.categoryId,
      settlesEntryId: original.settlesEntryId,
      reversesEntryId: original.id,
      reason: how.reason,
      movedToSpaceId: how.movedTo?.spaceId ?? null,
      movedToEntryId: how.movedTo?.entryId ?? null,
      requestSha256: cancelHash(original.id, how.action, how.movedTo?.entryId ?? ""),
      createdByUserId: space.userId,
    });
    // A confirmation link still waiting on this record no longer matches anything in the book (ADR-117). Answered
    // links stay with the old record, as history.
    await tx
      .update(confirmationRequests)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(and(eq(confirmationRequests.spaceId, space.spaceId), eq(confirmationRequests.entityType, "book_entry"), eq(confirmationRequests.entityId, original.id), eq(confirmationRequests.status, "pending")));
  }

  private async sameRequest(tx: DbExecutor, id: string, hash: string) {
    const [row] = await tx.select().from(bookEntries).where(eq(bookEntries.id, id)).limit(1);
    if (!row) return null;
    if (row.requestSha256 !== hash || row.reversesEntryId) throw conflict();
    return row;
  }

  private async entryIn(tx: DbExecutor, space: SpaceContext, entryId: string) {
    const [row] = await tx.select().from(bookEntries).where(and(eq(bookEntries.id, entryId), eq(bookEntries.spaceId, space.spaceId))).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That record was not found in this book.", 404);
    return row;
  }

  private load(space: SpaceContext, entryId: string) {
    return this.spaceDb.run(space.spaceId, (tx) => this.entryIn(tx, space, entryId));
  }

  private async view(space: SpaceContext, row: EntryRow) {
    const [view] = await this.named(space, await this.spaceDb.run(space.spaceId, (tx) => this.views(tx, space, [row])));
    return view!;
  }

  private async cancelledBy(tx: DbExecutor, entryId: string) {
    const [row] = await tx.select().from(bookEntries).where(eq(bookEntries.reversesEntryId, entryId)).limit(1);
    return row ?? null;
  }

  private async replacementOf(tx: DbExecutor, entryId: string) {
    const [row] = await tx.select({ id: bookEntries.id }).from(bookEntries).where(eq(bookEntries.replacesEntryId, entryId)).limit(1);
    return row?.id ?? null;
  }

  private async outstanding(tx: DbExecutor, owed: EntryRow) {
    const [row] = rowsOf<{ paid: string }>(await tx.execute(sql`SELECT coalesce(sum(e.amount_minor), 0)::text AS paid FROM book_entries e WHERE e.settles_entry_id = ${owed.id} AND ${LIVE}`));
    return owed.amountMinor - BigInt(row?.paid ?? "0");
  }

  /** Lending with money paid back on it can't be cancelled until the paying back is. */
  private async assertNothingSettles(tx: DbExecutor, original: EntryRow) {
    if (original.kind !== "lend" && original.kind !== "borrow") return;
    await this.lockLoan(tx, original.id);
    const [row] = rowsOf<{ n: string }>(await tx.execute(sql`SELECT count(*)::text AS n FROM book_entries e WHERE e.settles_entry_id = ${original.id} AND ${LIVE}`));
    if (Number(row?.n ?? 0) > 0) throw new ApiError("HAS_REPAYMENTS", "Money was paid back on this. Correct or remove the paying back first.", 409);
  }

  /**
   * Holds a loan until this transaction ends. Records can't be locked as rows (the book's role may only read and add
   * them), so a transaction-scoped advisory lock on the loan's id is used instead.
   */
  private async lockLoan(tx: DbExecutor, loanId: string) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`book-loan:${loanId}`}, 0))`);
  }

  /** Owners and editors correct any record; people who can add records correct their own, on the day they added it. */
  private mayCorrect(space: SpaceContext, entry: EntryRow) {
    if (space.status !== "active" || entry.reversesEntryId) return false;
    if (space.permissions.includes("book.correct")) return true;
    return space.permissions.includes("book.record") && entry.createdByUserId === space.userId && dayIn(space.timeZone, entry.createdAt) === dayIn(space.timeZone);
  }

  private assertMayCorrect(space: SpaceContext, entry: EntryRow) {
    if (!this.mayCorrect(space, entry)) throw new ApiError("SPACE_FORBIDDEN", "You can only correct records you added today. Ask the book's owner.", 403);
  }

  private async personNamed(tx: DbExecutor, spaceId: string, rawName: string) {
    const name = plainText(rawName, 120);
    if (!name) throw new ApiError("VALIDATION_FAILED", "Type their name.", 400, [{ field: "personName", message: "Needed." }]);
    const [found] = await tx.select({ id: bookPeople.id }).from(bookPeople).where(and(eq(bookPeople.spaceId, spaceId), sql`lower(${bookPeople.name}) = lower(${name})`)).orderBy(bookPeople.createdAt).limit(1);
    if (found) return found.id;
    const id = newId();
    await tx.insert(bookPeople).values({ id, spaceId, name });
    return id;
  }

  /** The book a record moves to: one the person can correct in, active, a book. Read as the tables' owner, filtered by the person. */
  private async targetBook(userId: string, spaceId: string) {
    const [row] = await this.db
      .select({ spaceId: spaces.id, kind: spaces.kind, name: spaces.name, status: spaces.status, currency: spaces.currency, role: spaceMembers.role })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, userId), eq(spaceMembers.status, "active"), ne(spaces.status, "closed")))
      .limit(1);
    if (!row || row.kind !== "book") throw new ApiError("VALIDATION_FAILED", "That book was not found.", 400, [{ field: "toBookId", message: "Not found." }]);
    if (row.status !== "active") throw new ApiError("VALIDATION_FAILED", "That book is archived. Bring it back first.", 400, [{ field: "toBookId", message: "Archived." }]);
    if (!spacePermissionsFor(row.kind, row.role).includes("book.correct")) throw new ApiError("SPACE_FORBIDDEN", "You can't move records into that book.", 403);
    return row;
  }

  /**
   * Names the other books records moved to or from: only books this person is in. Run after the book's transaction,
   * as the tables' owner, filtered by the person.
   */
  private async named<T extends { movedTo: BookLink | null; movedFrom: BookLink | null }>(space: SpaceContext, items: T[]): Promise<T[]> {
    const ids = [...new Set(items.flatMap((item) => [item.movedTo?.bookId, item.movedFrom?.bookId]).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return items;
    const rows = await this.db
      .select({ id: spaces.id, name: spaces.name })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .where(and(inArray(spaces.id, ids), eq(spaceMembers.userId, space.userId), eq(spaceMembers.status, "active"), ne(spaces.status, "closed")));
    const names = new Map(rows.map((row) => [row.id, row.name]));
    const link = (value: BookLink | null) => (value ? { ...value, bookName: names.get(value.bookId) ?? null } : null);
    return items.map((item) => ({ ...item, movedTo: link(item.movedTo), movedFrom: link(item.movedFrom) }));
  }

  /** Records as the screens show them. Only reads inside the book's transaction. */
  private async views(tx: DbExecutor, space: SpaceContext, rows: EntryRow[]) {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const personIds = [...new Set(rows.map((row) => row.personId).filter((id): id is string => Boolean(id)))];
    const categoryIds = [...new Set(rows.map((row) => row.categoryId).filter((id): id is string => Boolean(id)))];
    const userIds = [...new Set(rows.map((row) => row.createdByUserId))];
    const receiptRows = await tx
      .select({ uploadedByUserId: evidenceFiles.uploadedByUserId })
      .from(evidenceLinks)
      .innerJoin(evidenceFiles, eq(evidenceFiles.id, evidenceLinks.evidenceId))
      .where(and(eq(evidenceLinks.entityType, "book_entry"), inArray(evidenceLinks.entityId, ids)));
    for (const receipt of receiptRows) if (!userIds.includes(receipt.uploadedByUserId)) userIds.push(receipt.uploadedByUserId);
    const replacedIds = rows.map((row) => row.replacesEntryId).filter((id): id is string => Boolean(id));
    const people = personIds.length ? await tx.select({ id: bookPeople.id, name: bookPeople.name }).from(bookPeople).where(inArray(bookPeople.id, personIds)) : [];
    const categories = categoryIds.length ? await tx.select({ id: bookCategories.id, name: bookCategories.name }).from(bookCategories).where(inArray(bookCategories.id, categoryIds)) : [];
    const makers = rowsOf<{ id: string; display_name: string }>(await tx.execute(sql`SELECT id, display_name FROM users WHERE id IN (${sql.join(userIds.map((id) => sql`${id}::uuid`), sql`, `)})`));
    const cancels = await tx.select().from(bookEntries).where(inArray(bookEntries.reversesEntryId, ids));
    const replacements = await tx.select({ id: bookEntries.id, replacesEntryId: bookEntries.replacesEntryId }).from(bookEntries).where(inArray(bookEntries.replacesEntryId, ids));
    const replaced = replacedIds.length ? await tx.select({ id: bookEntries.id, amountMinor: bookEntries.amountMinor }).from(bookEntries).where(inArray(bookEntries.id, replacedIds)) : [];
    const paid = rowsOf<{ settles_entry_id: string; paid: string }>(
      await tx.execute(sql`SELECT e.settles_entry_id, sum(e.amount_minor)::text AS paid FROM book_entries e WHERE e.settles_entry_id IN (${idList}) AND ${LIVE} GROUP BY e.settles_entry_id`),
    );
    const receipts = await tx
      .select({ entityId: evidenceLinks.entityId, id: evidenceFiles.id, contentType: evidenceFiles.contentType, originalName: evidenceFiles.originalName, bytes: evidenceFiles.bytes, uploadedByUserId: evidenceFiles.uploadedByUserId })
      .from(evidenceLinks)
      .innerJoin(evidenceFiles, eq(evidenceFiles.id, evidenceLinks.evidenceId))
      .where(and(eq(evidenceLinks.entityType, "book_entry"), inArray(evidenceLinks.entityId, ids)));
    const named = <T extends { id: string; name: string }>(list: T[], id: string | null) => (id ? (list.find((item) => item.id === id) ?? null) : null);
    return rows.map((row) => {
      const cancel = cancels.find((item) => item.reversesEntryId === row.id);
      const replacement = replacements.find((item) => item.replacesEntryId === row.id);
      const was = replaced.find((item) => item.id === row.replacesEntryId);
      const state: "live" | "corrected" | "removed" | "moved" = !cancel ? "live" : cancel.movedToSpaceId ? "moved" : replacement ? "corrected" : "removed";
      const paidBack = BigInt(paid.find((item) => item.settles_entry_id === row.id)?.paid ?? "0");
      const lending = row.kind === "lend" || row.kind === "borrow";
      return {
        id: row.id,
        kind: row.kind,
        amountMinor: row.amountMinor.toString(),
        currency: row.currency,
        occurredAt: row.occurredAt.toISOString(),
        person: named(people, row.personId),
        category: named(categories, row.categoryId),
        note: row.note,
        reference: row.reference,
        dueOn: row.dueOn,
        settlesEntryId: row.settlesEntryId,
        source: row.source,
        createdBy: makers.find((maker) => maker.id === row.createdByUserId)?.display_name ?? null,
        createdAt: row.createdAt.toISOString(),
        state,
        cancelledAt: cancel?.createdAt.toISOString() ?? null,
        cancelReason: cancel?.reason ?? null,
        replacedById: replacement?.id ?? null,
        replacesEntryId: row.replacesEntryId,
        wasAmountMinor: was ? was.amountMinor.toString() : null,
        movedTo: cancel?.movedToSpaceId ? ({ bookId: cancel.movedToSpaceId, bookName: null } as BookLink) : null,
        movedFrom: row.movedFromSpaceId ? ({ bookId: row.movedFromSpaceId, bookName: null } as BookLink) : null,
        outstandingMinor: lending && state === "live" ? (row.amountMinor - paidBack).toString() : null,
        receipts: receipts
          .filter((item) => item.entityId === row.id)
          .map(({ id, contentType, originalName, bytes, uploadedByUserId }) => ({ id, contentType, originalName, bytes, uploadedBy: makers.find((maker) => maker.id === uploadedByUserId)?.display_name ?? null })),
      };
    });
  }

  private assertBook(space: SpaceContext) {
    if (space.kind !== "book") throw spaceNotFound();
  }

  private assertOpenBook(space: SpaceContext) {
    this.assertBook(space);
    if (space.status !== "active") throw new ApiError("BOOK_ARCHIVED", "This book is archived. Bring it back to add or change records.", 409);
  }
}
