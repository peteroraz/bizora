import { Inject, Injectable } from "@nestjs/common";
import {
  BOOK_STARTING_CATEGORIES,
  bookCategorySchema,
  bookCategoryUpdateSchema,
  bookCreateSchema,
  bookPersonSchema,
  bookPersonUpdateSchema,
  bookTotalMeaning,
  bookUpdateSchema,
  type BookType,
} from "@bizora/contracts";
import { and, asc, count, desc, eq, ne, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { bookCategories, bookPeople, books, confirmationRequests, evidenceFiles, spaceMembers, spaces } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { BookEntriesService } from "./book-entries.service.js";

type Actor = { userId: string; correlationId: string; ip?: string | null; userAgent?: string | null };

const phoneOf = (value: string | undefined) => {
  if (!value) return null;
  const cleaned = value.replace(/[^\d+]/g, "");
  if (cleaned.replace(/\D/g, "").length < 7) throw new ApiError("VALIDATION_FAILED", "That phone number looks too short.", 400, [{ field: "phone", message: "Check the number." }]);
  return cleaned.slice(0, 32);
};

/**
 * My Books (ADR-113): books, their categories and their people. A book is a space (ADR-107): everything inside it goes
 * through SpaceDb, so row-level security applies. Records come with MB2.
 */
@Injectable()
export class BooksService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(BookEntriesService) private readonly entries: BookEntriesService,
  ) {}

  /** A new book, with its creator as owner and the starting categories for its type. */
  async create(actor: Actor, raw: unknown) {
    await this.entitlements.assertFeature(actor.userId, "my_books");
    const input = bookCreateSchema.parse(raw ?? {});
    const plan = await this.entitlements.myBooksPlan(actor.userId);
    const [owned] = await this.db
      .select({ n: count() })
      .from(spaces)
      .where(and(eq(spaces.ownerUserId, actor.userId), eq(spaces.kind, "book"), eq(spaces.status, "active")));
    if (Number(owned?.n ?? 0) >= plan.limits.books) {
      throw new ApiError("PLAN_LIMIT", `Your plan allows ${plan.limits.books} books. Archive one you no longer use to start another.`, 402, [{ field: "books", message: `${owned?.n}/${plan.limits.books}` }]);
    }
    const description = input.description ? plainText(input.description, 300) || null : null;
    const created = await this.spaces.create(actor, { kind: "book", name: plainText(input.name, 120), currency: input.currency, timeZone: input.timeZone }, async (tx, spaceId) => {
      await tx.insert(books).values({ spaceId, bookType: input.type, totalMeaning: bookTotalMeaning(input.type), description });
      const starting = BOOK_STARTING_CATEGORIES[input.type];
      await tx.insert(bookCategories).values(starting.map(([name, direction], position) => ({ id: newId(), spaceId, name, direction, position })));
    });
    return { book: { ...created, type: input.type as BookType, totalMeaning: bookTotalMeaning(input.type), description } };
  }

  /** The person's books, newest first; archived ones only when asked. */
  async list(userId: string, archived: boolean) {
    const rows = await this.db
      .select({ id: spaces.id, name: spaces.name, status: spaces.status, currency: spaces.currency, role: spaceMembers.role, type: books.bookType, totalMeaning: books.totalMeaning, createdAt: spaces.createdAt })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
      .innerJoin(books, eq(books.spaceId, spaces.id))
      .where(and(eq(spaceMembers.userId, userId), eq(spaceMembers.status, "active"), eq(spaces.kind, "book"), archived ? eq(spaces.status, "archived") : eq(spaces.status, "active")))
      .orderBy(desc(spaces.createdAt));
    return { items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })) };
  }

  async get(space: SpaceContext) {
    this.assertBook(space);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [book] = await tx.select().from(books).where(eq(books.spaceId, space.spaceId)).limit(1);
      if (!book) throw spaceNotFound();
      const totals = await this.entries.totals(tx, space.spaceId);
      const [categories, people] = await Promise.all([
        tx.select().from(bookCategories).where(eq(bookCategories.spaceId, space.spaceId)).orderBy(asc(bookCategories.position), asc(bookCategories.createdAt)),
        tx.select().from(bookPeople).where(eq(bookPeople.spaceId, space.spaceId)).orderBy(asc(sql`lower(${bookPeople.name})`)),
      ]);
      return {
        book: {
          id: space.spaceId,
          name: space.name,
          status: space.status,
          currency: space.currency,
          timeZone: space.timeZone,
          type: book.bookType,
          totalMeaning: book.totalMeaning,
          description: book.description,
          role: space.role,
          permissions: space.permissions,
          createdAt: book.createdAt.toISOString(),
        },
        totals,
        categories: categories.map((category) => ({ id: category.id, name: category.name, direction: category.direction, archived: category.archived })),
        people: people.map((person) => ({ id: person.id, name: person.name, phone: person.phone, note: person.note })),
      };
    });
  }

  async update(space: SpaceContext, raw: unknown) {
    this.assertBook(space);
    const input = bookUpdateSchema.parse(raw ?? {});
    await this.spaceDb.run(space.spaceId, async (tx) => {
      if (input.name !== undefined) {
        const name = plainText(input.name, 120);
        if (!name) throw new ApiError("VALIDATION_FAILED", "Give the book a name.", 400, [{ field: "name", message: "Needed." }]);
        await tx.update(spaces).set({ name, updatedAt: new Date() }).where(eq(spaces.id, space.spaceId));
      }
      if (input.description !== undefined) {
        await tx.update(books).set({ description: input.description ? plainText(input.description, 300) || null : null }).where(eq(books.spaceId, space.spaceId));
      }
    });
    await this.spaces.record(space, space.spaceId, "book.updated", "space", space.spaceId, { fields: Object.keys(input) });
    return this.get({ ...space, name: input.name !== undefined ? plainText(input.name, 120) : space.name });
  }

  /** Archived books are kept and can be restored; they stop counting towards the plan's books. */
  async setArchived(space: SpaceContext, archived: boolean) {
    this.assertBook(space);
    if (!archived) {
      const plan = await this.entitlements.myBooksPlan(space.userId);
      const [owned] = await this.db.select({ n: count() }).from(spaces).where(and(eq(spaces.ownerUserId, space.userId), eq(spaces.kind, "book"), eq(spaces.status, "active")));
      if (Number(owned?.n ?? 0) >= plan.limits.books) throw new ApiError("PLAN_LIMIT", `Your plan allows ${plan.limits.books} books. Archive another first.`, 402);
    }
    await this.spaceDb.run(space.spaceId, (tx) => tx.update(spaces).set({ status: archived ? "archived" : "active", updatedAt: new Date() }).where(eq(spaces.id, space.spaceId)));
    await this.spaces.record(space, space.spaceId, archived ? "book.archived" : "book.restored", "space", space.spaceId);
    return { id: space.spaceId, status: archived ? "archived" : "active" };
  }

  /** Deleting is only for a book with nothing in it; once it holds anything, it can only be archived (document 1). */
  async remove(space: SpaceContext) {
    this.assertBook(space);
    await this.spaceDb.run(space.spaceId, async (tx) => {
      const [files] = await tx.select({ n: count() }).from(evidenceFiles).where(eq(evidenceFiles.spaceId, space.spaceId));
      const [links] = await tx.select({ n: count() }).from(confirmationRequests).where(eq(confirmationRequests.spaceId, space.spaceId));
      const records = await this.entries.countIn(tx, space.spaceId);
      if (Number(files?.n ?? 0) + Number(links?.n ?? 0) + records > 0) {
        throw new ApiError("BOOK_NOT_EMPTY", "This book has records in it, so it can't be deleted. Archive it instead.", 409);
      }
      await tx.update(spaces).set({ status: "closed", updatedAt: new Date() }).where(eq(spaces.id, space.spaceId));
    });
    await this.spaces.record(space, space.spaceId, "book.deleted", "space", space.spaceId);
    return { id: space.spaceId, deleted: true };
  }

  async addCategory(space: SpaceContext, raw: unknown) {
    this.assertBook(space);
    const input = bookCategorySchema.parse(raw ?? {});
    const name = plainText(input.name, 60);
    const id = newId();
    await this.spaceDb.run(space.spaceId, async (tx) => {
      await this.assertNewName(tx, space, name);
      const [last] = await tx.select({ n: sql<number>`coalesce(max(${bookCategories.position}), -1)::int` }).from(bookCategories).where(eq(bookCategories.spaceId, space.spaceId));
      await tx.insert(bookCategories).values({ id, spaceId: space.spaceId, name, direction: input.direction, position: Number(last?.n ?? -1) + 1 });
    });
    return { category: { id, name, direction: input.direction, archived: false } };
  }

  async updateCategory(space: SpaceContext, categoryId: string, raw: unknown) {
    this.assertBook(space);
    const input = bookCategoryUpdateSchema.parse(raw ?? {});
    const changed = await this.spaceDb.run(space.spaceId, async (tx) => {
      const name = input.name !== undefined ? plainText(input.name, 60) : undefined;
      if (name) await this.assertNewName(tx, space, name, categoryId);
      return tx
        .update(bookCategories)
        .set({ ...(name ? { name } : {}), ...(input.archived !== undefined ? { archived: input.archived } : {}) })
        .where(and(eq(bookCategories.id, categoryId), eq(bookCategories.spaceId, space.spaceId)))
        .returning();
    });
    const [category] = changed;
    if (!category) throw new ApiError("NOT_FOUND", "That category was not found in this book.", 404);
    return { category: { id: category.id, name: category.name, direction: category.direction, archived: category.archived } };
  }

  async addPerson(space: SpaceContext, raw: unknown) {
    this.assertBook(space);
    const input = bookPersonSchema.parse(raw ?? {});
    const person = { id: newId(), spaceId: space.spaceId, name: plainText(input.name, 120), phone: phoneOf(input.phone), note: input.note ? plainText(input.note, 200) || null : null };
    if (!person.name) throw new ApiError("VALIDATION_FAILED", "Type their name.", 400, [{ field: "name", message: "Needed." }]);
    // A person with the same name is allowed (two people can share a name), but the app is told so it can ask.
    const same = await this.spaceDb.run(space.spaceId, async (tx) => {
      const found = await tx.select({ id: bookPeople.id }).from(bookPeople).where(and(eq(bookPeople.spaceId, space.spaceId), sql`lower(${bookPeople.name}) = lower(${person.name})`)).limit(1);
      await tx.insert(bookPeople).values(person);
      return found.length > 0;
    });
    return { person: { id: person.id, name: person.name, phone: person.phone, note: person.note }, sameName: same };
  }

  async updatePerson(space: SpaceContext, personId: string, raw: unknown) {
    this.assertBook(space);
    const input = bookPersonUpdateSchema.parse(raw ?? {});
    const changes = {
      ...(input.name !== undefined ? { name: plainText(input.name, 120) } : {}),
      ...(input.phone !== undefined ? { phone: phoneOf(input.phone) } : {}),
      ...(input.note !== undefined ? { note: plainText(input.note, 200) || null } : {}),
    };
    if (changes.name === "") throw new ApiError("VALIDATION_FAILED", "Type their name.", 400, [{ field: "name", message: "Needed." }]);
    const [person] = await this.spaceDb.run(space.spaceId, (tx) =>
      tx.update(bookPeople).set({ ...changes, updatedAt: new Date() }).where(and(eq(bookPeople.id, personId), eq(bookPeople.spaceId, space.spaceId))).returning(),
    );
    if (!person) throw new ApiError("NOT_FOUND", "That person was not found in this book.", 404);
    return { person: { id: person.id, name: person.name, phone: person.phone, note: person.note } };
  }

  private assertBook(space: SpaceContext) {
    // A group id on a book route answers as if it were not there.
    if (space.kind !== "book") throw spaceNotFound();
  }

  private async assertNewName(tx: DbExecutor, space: SpaceContext, name: string, exceptId?: string) {
    if (!name) throw new ApiError("VALIDATION_FAILED", "Give it a name.", 400, [{ field: "name", message: "Needed." }]);
    const clash = await tx
      .select({ id: bookCategories.id })
      .from(bookCategories)
      .where(and(eq(bookCategories.spaceId, space.spaceId), sql`lower(${bookCategories.name}) = lower(${name})`, ...(exceptId ? [ne(bookCategories.id, exceptId)] : [])))
      .limit(1);
    if (clash.length > 0) throw new ApiError("CONFLICT", "This book already has a category with that name.", 409, [{ field: "name", message: "Taken." }]);
  }
}

