import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  BOOK_COLLECTIONS_MAX,
  BOOK_LIST_MAX_PEOPLE,
  BOOK_LISTS_MAX,
  bookCollectionCloseSchema,
  bookCollectionCreateSchema,
  bookCollectionDueSchema,
  bookListAddSchema,
  bookListCreateSchema,
  bookListRenameSchema,
  collectionState,
  memberKey,
  normalizePhoneToE164,
  parseMemberList,
  periodEnd,
  periodStart,
  nextPeriodStart,
  phoneCountryFor,
  readsAsRecords,
  type CollectionRepeat,
  type CollectionState,
} from "@bizora/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { DbExecutor } from "../../db/database.js";
import { bookCategories, bookCollectionDues, bookCollectionPeriods, bookCollections, bookListPeople, bookLists, bookPeople } from "../../db/schema.js";
import { plainText } from "../evidence/clean-receipt.js";
import { EvidenceService } from "../evidence/evidence.service.js";
import { FileTextError, fileText } from "../evidence/file-text.js";
import { rowsOf } from "../pricing/rows.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { LIVE_PAYMENT, paidOnDues } from "./collection-sums.js";

type Collection = typeof bookCollections.$inferSelect;
/** Rounds made at once for a collection that started long ago: ten years of months. */
const MAX_ROUNDS = 120;

/**
 * My Books collections (ADR-143): lists of the book's people, and collections from them (rent, dues, a levy).
 *
 * - A list is kept in the book and used again. People come from the book, from lines pasted from WhatsApp, or from
 *   a CSV or Excel file. A name already in the book (with the same phone, or no phone) is the same person.
 * - A collection expects a fixed amount from each person, or any amount, once, monthly or yearly. Each round gets a
 *   line for everyone on the list when the round begins. Rounds are made when the collection is opened, up to today,
 *   so no job is needed.
 * - Payments are Money in records that name a line (BookEntriesService). What a line has paid is always worked out
 *   from the live records, so a removed or corrected payment can never leave a line wrong.
 */
@Injectable()
export class BookCollectionsService {
  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(EvidenceService) private readonly evidence: EvidenceService,
  ) {}

  // ---- Lists ----

  async lists(space: SpaceContext) {
    this.assertBook(space);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = rowsOf<{ id: string; name: string; people: number; created_at: string | Date }>(
        await tx.execute(sql`
          SELECT l.id, l.name, l.created_at, (SELECT count(*)::int FROM book_list_people p WHERE p.list_id = l.id AND p.removed_at IS NULL) AS people
          FROM book_lists l WHERE l.space_id = ${space.spaceId}::uuid AND NOT l.archived ORDER BY l.created_at`),
      );
      return { items: rows.map((row) => ({ id: row.id, name: row.name, people: row.people, createdAt: text(row.created_at) })) };
    });
  }

  async createList(space: SpaceContext, raw: unknown) {
    this.assertBook(space);
    const input = bookListCreateSchema.parse(raw ?? {});
    const name = plainText(input.name, 80);
    if (!name) invalid("name", "Give the list a name.");
    const id = randomUUID();
    await this.spaceDb.run(space.spaceId, async (tx) => {
      const [count] = rowsOf<{ n: number }>(await tx.execute(sql`SELECT count(*)::int AS n FROM book_lists WHERE space_id = ${space.spaceId}::uuid AND NOT archived`));
      if ((count?.n ?? 0) >= BOOK_LISTS_MAX) invalid("name", `A book holds up to ${BOOK_LISTS_MAX} lists.`);
      await tx.insert(bookLists).values({ id, spaceId: space.spaceId, name, createdByUserId: space.userId });
    });
    await this.spaces.record(space, space.spaceId, "book.list.created", "book_list", id, { name });
    return { list: await this.list(space, id) };
  }

  async renameList(space: SpaceContext, listId: string, raw: unknown) {
    this.assertBook(space);
    const input = bookListRenameSchema.parse(raw ?? {});
    const name = plainText(input.name, 80);
    if (!name) invalid("name", "Give the list a name.");
    await this.spaceDb.run(space.spaceId, async (tx) => {
      await this.listIn(tx, space, listId);
      await tx.update(bookLists).set({ name }).where(eq(bookLists.id, listId));
    });
    return { list: await this.list(space, listId) };
  }

  /** A list with the people on it, in the order they were added. */
  async list(space: SpaceContext, listId: string) {
    this.assertBook(space);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const list = await this.listIn(tx, space, listId);
      const people = rowsOf<{ person_id: string; name: string; phone: string | null }>(
        await tx.execute(sql`
          SELECT lp.person_id, bp.name, bp.phone FROM book_list_people lp JOIN book_people bp ON bp.id = lp.person_id
          WHERE lp.list_id = ${listId}::uuid AND lp.removed_at IS NULL ORDER BY lp.position, bp.name`),
      );
      return { id: list.id, name: list.name, people: people.map((row) => ({ personId: row.person_id, name: row.name, phone: row.phone })) };
    });
  }

  /**
   * Adds people to a list: some of the book's people by id, or pasted lines ("Ada Obi 0803…"), which find the book's
   * person of that name or add one. `dryRun` shows what would happen. Anyone added joins the round now of each open
   * collection from this list.
   */
  async addToList(space: SpaceContext, listId: string, raw: unknown) {
    this.assertBook(space);
    const input = bookListAddSchema.parse(raw ?? {});
    return this.addPeople(space, listId, { personIds: input.personIds ?? [], text: input.text ?? "", dryRun: input.dryRun === true });
  }

  /** Adds everyone in a CSV or Excel file already uploaded to the book: a name and a phone on each row. */
  async addFromFile(space: SpaceContext, listId: string, evidenceId: string, dryRun: boolean) {
    this.assertBook(space);
    const file = await this.evidence.file(space, evidenceId);
    if (!readsAsRecords(file.contentType) || file.contentType.startsWith("audio/")) {
      throw new ApiError("VALIDATION_FAILED", "Choose a CSV, Excel or Word file with a name (and a phone) on each line.", 400);
    }
    let lines: string;
    try {
      lines = fileText(file.bytes, file.contentType).text;
    } catch (error) {
      if (error instanceof FileTextError) throw new ApiError("UNSUPPORTED_FILE", "That file couldn't be opened. Save it again as .xlsx or .csv and upload it.", 415);
      throw error;
    }
    // The reader's sheet names ("Sheet 1") and a row of headings ("Name, Phone") aren't people.
    const rows = lines.split(/\r?\n/).filter((row) => !/^Sheet \d+$/.test(row.trim()));
    const heading = rows.findIndex((row) => row.trim() !== "");
    if (heading >= 0 && /\bname\b/i.test(rows[heading]!) && !/\d{4}/.test(rows[heading]!)) rows.splice(heading, 1);
    return this.addPeople(space, listId, { personIds: [], text: rows.join("\n"), dryRun });
  }

  async removeFromList(space: SpaceContext, listId: string, personId: string) {
    this.assertBook(space);
    await this.spaceDb.run(space.spaceId, async (tx) => {
      await this.listIn(tx, space, listId);
      const done = await tx
        .update(bookListPeople)
        .set({ removedAt: new Date() })
        .where(and(eq(bookListPeople.listId, listId), eq(bookListPeople.personId, personId), isNull(bookListPeople.removedAt)))
        .returning({ personId: bookListPeople.personId });
      if (!done.length) throw new ApiError("NOT_FOUND", "That person is not on this list.", 404);
      // They leave the round now of each open collection, unless they have paid something in it.
      await tx.execute(sql`
        DELETE FROM book_collection_dues d USING book_collection_periods p, book_collections c
        WHERE d.period_id = p.id AND p.collection_id = c.id AND c.list_id = ${listId}::uuid AND c.closed_at IS NULL AND d.person_id = ${personId}::uuid
          AND p.starts_on = (SELECT max(p2.starts_on) FROM book_collection_periods p2 WHERE p2.collection_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM book_entries e WHERE e.collection_due_id = d.id)`);
    });
    await this.spaces.record(space, space.spaceId, "book.list.person_removed", "book_list", listId, { personId });
    return { list: await this.list(space, listId) };
  }

  // ---- Collections ----

  async collections(space: SpaceContext) {
    this.assertBook(space);
    const today = dayIn(space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await tx.select().from(bookCollections).where(eq(bookCollections.spaceId, space.spaceId)).orderBy(sql`${bookCollections.closedAt} IS NOT NULL`, sql`${bookCollections.createdAt} DESC`);
      const items = [];
      for (const row of rows) items.push(await this.summary(tx, row, today));
      return { items };
    });
  }

  async createCollection(space: SpaceContext, raw: unknown) {
    this.assertBook(space);
    const input = bookCollectionCreateSchema.parse(raw ?? {});
    const name = plainText(input.name, 80);
    if (!name) invalid("name", "Give the collection a name.");
    const hash = createHash("sha256").update(JSON.stringify([input.listId, name, input.amountMinor, input.repeat, input.startsOn, input.categoryId ?? null])).digest("hex");
    const created = await this.spaceDb.run(space.spaceId, async (tx) => {
      const [again] = await tx.select().from(bookCollections).where(eq(bookCollections.id, input.id)).limit(1);
      if (again) {
        if (again.spaceId !== space.spaceId || again.requestHash !== hash) throw new ApiError("CONFLICT", "That id was already used for a different collection.", 409);
        return { id: again.id, replayed: true };
      }
      await this.listIn(tx, space, input.listId);
      const [count] = rowsOf<{ n: number }>(await tx.execute(sql`SELECT count(*)::int AS n FROM book_collections WHERE space_id = ${space.spaceId}::uuid AND closed_at IS NULL`));
      if ((count?.n ?? 0) >= BOOK_COLLECTIONS_MAX) invalid("name", `A book has up to ${BOOK_COLLECTIONS_MAX} open collections. Close one first.`);
      if (input.categoryId) {
        const [category] = await tx.select().from(bookCategories).where(and(eq(bookCategories.id, input.categoryId), eq(bookCategories.spaceId, space.spaceId))).limit(1);
        if (!category || category.archived || category.direction === "out") invalid("categoryId", "Choose a money in category of this book.");
      }
      if (input.startsOn < "2000-01-01") invalid("startsOn", "Check the date: it is before the year 2000.");
      await tx.insert(bookCollections).values({
        id: input.id,
        spaceId: space.spaceId,
        listId: input.listId,
        name,
        amountMinor: input.amountMinor === null ? null : BigInt(input.amountMinor),
        repeat: input.repeat,
        startsOn: input.startsOn,
        categoryId: input.categoryId ?? null,
        requestHash: hash,
        createdByUserId: space.userId,
      });
      return { id: input.id, replayed: false };
    });
    if (!created.replayed) await this.spaces.record(space, space.spaceId, "book.collection.created", "book_collection", created.id, { name, amountMinor: input.amountMinor, repeat: input.repeat });
    return { collection: await this.collection(space, created.id, {}), replayed: created.replayed };
  }

  /** A collection with its rounds, and everyone's line in one round (the one now, unless another is asked for). */
  async collection(space: SpaceContext, collectionId: string, query: { period?: string }) {
    this.assertBook(space);
    const today = dayIn(space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.collectionIn(tx, space, collectionId);
      await this.ensureRounds(tx, row, today);
      const periods = await tx.select().from(bookCollectionPeriods).where(eq(bookCollectionPeriods.collectionId, row.id)).orderBy(sql`${bookCollectionPeriods.startsOn} DESC`);
      const chosen = (query.period && periods.find((period) => period.id === query.period)) || periods[0] || null;
      const dues = chosen ? await this.duesOf(tx, chosen.id) : [];
      const summaries = await this.periodTotals(tx, periods.map((period) => period.id));
      return {
        ...(await this.summary(tx, row, today)),
        periods: periods.map((period) => ({ id: period.id, startsOn: period.startsOn, endsOn: period.endsOn, ...summaries.get(period.id)! })),
        period: chosen ? { id: chosen.id, startsOn: chosen.startsOn, endsOn: chosen.endsOn, ...summaries.get(chosen.id)! } : null,
        dues,
      };
    });
  }

  /** A different amount for one person in one round. Never less than they have already paid. */
  async setDue(space: SpaceContext, collectionId: string, dueId: string, raw: unknown) {
    this.assertBook(space);
    const input = bookCollectionDueSchema.parse(raw ?? {});
    const row = await this.spaceDb.run(space.spaceId, async (tx) => {
      const collection = await this.collectionIn(tx, space, collectionId);
      if (collection.closedAt) throw new ApiError("CONFLICT", "This collection is closed.", 409);
      const found = rowsOf<{ id: string }>(
        await tx.execute(sql`SELECT d.id FROM book_collection_dues d JOIN book_collection_periods p ON p.id = d.period_id WHERE d.id = ${dueId}::uuid AND p.collection_id = ${collection.id}::uuid FOR UPDATE OF d`),
      );
      if (!found[0]) throw new ApiError("NOT_FOUND", "That line is not in this collection.", 404);
      const paid = (await paidOnDues(tx, [dueId])).get(dueId) ?? 0n;
      if (input.amountMinor !== null && BigInt(input.amountMinor) < paid) invalid("amountMinor", "That is less than they have already paid.");
      await tx.update(bookCollectionDues).set({ amountMinor: input.amountMinor === null ? null : BigInt(input.amountMinor) }).where(eq(bookCollectionDues.id, dueId));
      return collection;
    });
    await this.spaces.record(space, space.spaceId, "book.collection.due_changed", "book_collection", row.id, { dueId, amountMinor: input.amountMinor });
    return { collection: await this.collection(space, collectionId, {}) };
  }

  /** Stops the collection: no new rounds, no new payments. What was paid stays. */
  async close(space: SpaceContext, collectionId: string, raw: unknown) {
    this.assertBook(space);
    bookCollectionCloseSchema.parse(raw ?? {});
    await this.spaceDb.run(space.spaceId, async (tx) => {
      const row = await this.collectionIn(tx, space, collectionId);
      if (!row.closedAt) await tx.update(bookCollections).set({ closedAt: new Date() }).where(eq(bookCollections.id, row.id));
    });
    await this.spaces.record(space, space.spaceId, "book.collection.closed", "book_collection", collectionId, {});
    return { collection: await this.collection(space, collectionId, {}) };
  }

  // ---- Inside ----

  private async addPeople(space: SpaceContext, listId: string, input: { personIds: string[]; text: string; dryRun: boolean }) {
    const parsed = input.text.trim() ? parseMemberList(input.text, phoneCountryFor(space.currency), normalizePhoneToE164) : { members: [], problems: [] };
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      await this.listIn(tx, space, listId);
      // Everyone named by the lines: the book's person of that name and phone, or a new one.
      const book = await tx.select({ id: bookPeople.id, name: bookPeople.name, phone: bookPeople.phone }).from(bookPeople).where(eq(bookPeople.spaceId, space.spaceId));
      const byName = new Map<string, typeof book>();
      for (const person of book) byName.set(memberKey(person.name, null), [...(byName.get(memberKey(person.name, null)) ?? []), person]);
      const chosen: { id: string | null; name: string; phone: string | null }[] = [];
      for (const id of input.personIds) {
        const person = book.find((entry) => entry.id === id);
        if (!person) invalid("personIds", "Someone chosen is not in this book.");
        chosen.push(person);
      }
      for (const member of parsed.members) {
        const same = (byName.get(memberKey(member.name, null)) ?? []).find((person) => !member.phone || !person.phone || person.phone === member.phone);
        chosen.push(same ?? { id: null, name: member.name, phone: member.phone });
      }
      const current = rowsOf<{ person_id: string; removed: boolean; position: number }>(
        await tx.execute(sql`SELECT person_id, removed_at IS NOT NULL AS removed, position FROM book_list_people WHERE list_id = ${listId}::uuid`),
      );
      const onList = new Set(current.filter((row) => !row.removed).map((row) => row.person_id));
      const unique = chosen.filter((person, index) => (person.id ? chosen.findIndex((other) => other.id === person.id) === index : true));
      const adding = unique.filter((person) => !person.id || !onList.has(person.id));
      const already = unique.length - adding.length;
      if (onList.size + adding.length > BOOK_LIST_MAX_PEOPLE) invalid("text", `A list holds up to ${BOOK_LIST_MAX_PEOPLE} people.`);
      if (input.dryRun) return { adding, already, added: 0 };

      let position = Math.max(0, ...current.map((row) => row.position)) + 1;
      const addedIds: string[] = [];
      for (const person of adding) {
        let id = person.id;
        if (!id) {
          id = randomUUID();
          await tx.insert(bookPeople).values({ id, spaceId: space.spaceId, name: person.name, phone: person.phone });
        }
        await tx
          .insert(bookListPeople)
          .values({ listId, personId: id, spaceId: space.spaceId, position })
          .onConflictDoUpdate({ target: [bookListPeople.listId, bookListPeople.personId], set: { removedAt: null, position, addedAt: new Date() } });
        position += 1;
        addedIds.push(id);
      }
      // Newcomers join the round now of each open collection from this list, at the collection's amount.
      if (addedIds.length) {
        await tx.execute(sql`
          INSERT INTO book_collection_dues (space_id, period_id, person_id, amount_minor)
          SELECT c.space_id, p.id, person.id, c.amount_minor
          FROM book_collections c JOIN book_collection_periods p ON p.collection_id = c.id
            AND p.starts_on = (SELECT max(p2.starts_on) FROM book_collection_periods p2 WHERE p2.collection_id = c.id)
          CROSS JOIN unnest(ARRAY[${sql.join(addedIds.map((id) => sql`${id}::uuid`), sql`, `)}]) AS person(id)
          WHERE c.list_id = ${listId}::uuid AND c.closed_at IS NULL
          ON CONFLICT (period_id, person_id) DO NOTHING`);
      }
      return { adding, already, added: addedIds.length };
    });
    if (!input.dryRun && result.added) await this.spaces.record(space, space.spaceId, "book.list.people_added", "book_list", listId, { count: result.added });
    return {
      added: result.added,
      already: result.already,
      // What a dry run would add: the people found, new ones marked.
      preview: result.adding.map((person) => ({ name: person.name, phone: person.phone, inBook: Boolean(person.id) })),
      problems: parsed.problems,
      list: input.dryRun ? null : await this.list(space, listId),
    };
  }

  /** Makes the rounds up to today, each with a line for everyone on the list when it began. */
  private async ensureRounds(tx: DbExecutor, row: Collection, today: string) {
    if (row.closedAt) return;
    const last = periodStart(row.repeat as CollectionRepeat, row.startsOn, today);
    if (!last) return;
    const [latest] = rowsOf<{ starts_on: string | Date }>(await tx.execute(sql`SELECT max(starts_on)::text AS starts_on FROM book_collection_periods WHERE collection_id = ${row.id}::uuid`));
    let start: string | null = latest?.starts_on ? text(latest.starts_on)!.slice(0, 10) : null;
    start = start ? nextPeriodStart(row.repeat as CollectionRepeat, row.startsOn, start) : row.startsOn;
    let made = 0;
    while (start && start <= last && made < MAX_ROUNDS) {
      const [period] = await tx
        .insert(bookCollectionPeriods)
        .values({ spaceId: row.spaceId, collectionId: row.id, startsOn: start, endsOn: periodEnd(row.repeat as CollectionRepeat, row.startsOn, start) })
        .onConflictDoNothing()
        .returning({ id: bookCollectionPeriods.id });
      if (period) {
        await tx.execute(sql`
          INSERT INTO book_collection_dues (space_id, period_id, person_id, amount_minor)
          SELECT ${row.spaceId}::uuid, ${period.id}::uuid, lp.person_id, ${row.amountMinor === null ? null : row.amountMinor.toString()}::bigint
          FROM book_list_people lp WHERE lp.list_id = ${row.listId}::uuid AND lp.removed_at IS NULL
          ON CONFLICT (period_id, person_id) DO NOTHING`);
      }
      start = nextPeriodStart(row.repeat as CollectionRepeat, row.startsOn, start);
      made += 1;
    }
  }

  private async duesOf(tx: DbExecutor, periodId: string) {
    const rows = rowsOf<{ id: string; person_id: string; name: string; phone: string | null; amount_minor: string | null }>(
      await tx.execute(sql`
        SELECT d.id, d.person_id, bp.name, bp.phone, d.amount_minor::text AS amount_minor FROM book_collection_dues d JOIN book_people bp ON bp.id = d.person_id
        WHERE d.period_id = ${periodId}::uuid ORDER BY bp.name`),
    );
    const payments = rowsOf<{ due_id: string; entry_id: string; amount_minor: string; occurred_at: string | Date; has_proof: boolean }>(
      await tx.execute(sql`
        SELECT e.collection_due_id AS due_id, e.id AS entry_id, e.amount_minor::text AS amount_minor, e.occurred_at,
          EXISTS (SELECT 1 FROM evidence_links l WHERE l.entity_type = 'book_entry' AND l.entity_id = e.id) AS has_proof
        FROM book_entries e JOIN book_collection_dues d ON d.id = e.collection_due_id
        WHERE d.period_id = ${periodId}::uuid AND ${LIVE_PAYMENT} ORDER BY e.occurred_at DESC`),
    );
    return rows.map((row) => {
      const mine = payments.filter((payment) => payment.due_id === row.id);
      const paid = mine.reduce((sum, payment) => sum + BigInt(payment.amount_minor), 0n);
      const expected = row.amount_minor === null ? null : BigInt(row.amount_minor);
      return {
        id: row.id,
        personId: row.person_id,
        name: row.name,
        phone: row.phone,
        expectedMinor: expected?.toString() ?? null,
        paidMinor: paid.toString(),
        leftMinor: expected === null ? null : (expected > paid ? expected - paid : 0n).toString(),
        state: collectionState(expected, paid),
        payments: mine.map((payment) => ({ entryId: payment.entry_id, amountMinor: payment.amount_minor, occurredAt: text(payment.occurred_at)!, hasProof: payment.has_proof })),
      };
    });
  }

  /** Each round's totals: what is expected (none if any line is open), what came in, and how many lines are in each state. */
  private async periodTotals(tx: DbExecutor, periodIds: string[]) {
    const totals = new Map<string, { expectedMinor: string | null; collectedMinor: string; counts: Record<CollectionState, number> }>();
    if (!periodIds.length) return totals;
    const rows = rowsOf<{ period_id: string; amount_minor: string | null; paid: string }>(
      await tx.execute(sql`
        SELECT d.period_id, d.amount_minor::text AS amount_minor,
          coalesce((SELECT sum(e.amount_minor) FROM book_entries e WHERE e.collection_due_id = d.id AND ${LIVE_PAYMENT}), 0)::text AS paid
        FROM book_collection_dues d WHERE d.period_id IN (${sql.join(periodIds.map((id) => sql`${id}::uuid`), sql`, `)})`),
    );
    for (const id of periodIds) totals.set(id, { expectedMinor: "0", collectedMinor: "0", counts: { paid: 0, part: 0, not_paid: 0 } });
    for (const row of rows) {
      const total = totals.get(row.period_id)!;
      const expected = row.amount_minor === null ? null : BigInt(row.amount_minor);
      const paid = BigInt(row.paid);
      total.collectedMinor = (BigInt(total.collectedMinor) + paid).toString();
      total.expectedMinor = total.expectedMinor === null || expected === null ? null : (BigInt(total.expectedMinor) + expected).toString();
      total.counts[collectionState(expected, paid)] += 1;
    }
    return totals;
  }

  private async summary(tx: DbExecutor, row: Collection, today: string) {
    await this.ensureRounds(tx, row, today);
    const [list] = await tx.select({ name: bookLists.name }).from(bookLists).where(eq(bookLists.id, row.listId)).limit(1);
    const [current] = await tx.select().from(bookCollectionPeriods).where(eq(bookCollectionPeriods.collectionId, row.id)).orderBy(sql`${bookCollectionPeriods.startsOn} DESC`).limit(1);
    const totals = current ? (await this.periodTotals(tx, [current.id])).get(current.id)! : null;
    return {
      id: row.id,
      name: row.name,
      listId: row.listId,
      listName: list?.name ?? "",
      amountMinor: row.amountMinor?.toString() ?? null,
      repeat: row.repeat,
      startsOn: row.startsOn,
      categoryId: row.categoryId,
      closed: Boolean(row.closedAt),
      current: current && totals ? { id: current.id, startsOn: current.startsOn, endsOn: current.endsOn, ...totals } : null,
    };
  }

  private async listIn(tx: DbExecutor, space: SpaceContext, listId: string) {
    if (!UUID.test(listId)) throw listMissing();
    const [list] = await tx.select().from(bookLists).where(and(eq(bookLists.id, listId), eq(bookLists.spaceId, space.spaceId), eq(bookLists.archived, false))).limit(1);
    if (!list) throw listMissing();
    return list;
  }

  private async collectionIn(tx: DbExecutor, space: SpaceContext, collectionId: string) {
    if (!UUID.test(collectionId)) throw collectionMissing();
    const [row] = await tx.select().from(bookCollections).where(and(eq(bookCollections.id, collectionId), eq(bookCollections.spaceId, space.spaceId))).limit(1);
    if (!row) throw collectionMissing();
    return row;
  }

  private assertBook(space: SpaceContext) {
    if (space.kind !== "book") throw spaceNotFound();
  }
}

const UUID = /^[0-9a-f-]{36}$/i;
const text = (value: string | Date | null) => (value === null ? null : typeof value === "string" ? value : value.toISOString());
const listMissing = () => new ApiError("NOT_FOUND", "That list was not found in this book.", 404);
const collectionMissing = () => new ApiError("NOT_FOUND", "That collection was not found in this book.", 404);

function invalid(field: string, message: string): never {
  throw new ApiError("VALIDATION_FAILED", message, 400, [{ field, message }]);
}
