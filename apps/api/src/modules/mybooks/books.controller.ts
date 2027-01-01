import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { assertPersonSignIn, SpaceGuard } from "../spaces/space.guard.js";
import { BookEntriesService } from "./book-entries.service.js";
import { BookConfirmationsService } from "./book-confirmations.service.js";
import { BookVoiceService } from "./book-voice.service.js";
import { BookFilesService } from "./book-files.service.js";
import { BooksService } from "./books.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/** A person's books: making one and listing them (ADR-113). */
@Controller("api/v1/books")
@UseGuards(SessionGuard)
export class BooksController {
  constructor(
    @Inject(BooksService) private readonly books: BooksService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest, @Query("archived") archived?: string) {
    const identity = await this.person(req);
    return success(await this.books.list(identity.userId, archived === "1" || archived === "true"), req.correlationId ?? "books");
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const identity = await this.person(req);
    const ua = req.headers["user-agent"];
    return success(await this.books.create({ userId: identity.userId, correlationId: req.correlationId ?? "books", ip: req.ip ?? null, userAgent: typeof ua === "string" ? ua.slice(0, 512) : null }, body), req.correlationId ?? "books");
  }

  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity;
  }
}

/** One book: its details, categories and people (ADR-113). */
@Controller("api/v1/books/:spaceId")
@UseGuards(SpaceGuard)
export class BookController {
  constructor(@Inject(BooksService) private readonly books: BooksService) {}

  @Get()
  @RequireSpacePermission("book.read")
  async get(@CurrentSpace() space: SpaceContext) {
    return success(await this.books.get(space), space.correlationId);
  }

  @Patch()
  @RequireSpacePermission("book.manage")
  async update(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.books.update(space, body), space.correlationId);
  }

  @Post("archive")
  @HttpCode(200)
  @RequireSpacePermission("book.manage")
  async archive(@CurrentSpace() space: SpaceContext) {
    return success(await this.books.setArchived(space, true), space.correlationId);
  }

  @Post("restore")
  @HttpCode(200)
  @RequireSpacePermission("book.manage")
  async restore(@CurrentSpace() space: SpaceContext) {
    return success(await this.books.setArchived(space, false), space.correlationId);
  }

  @Post("delete")

  @ConfirmItsYou("delete_book")
  @HttpCode(200)
  @RequireSpacePermission("book.manage")
  async remove(@CurrentSpace() space: SpaceContext) {
    return success(await this.books.remove(space), space.correlationId);
  }

  @Post("categories")
  @RequireSpacePermission("book.record")
  async addCategory(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.books.addCategory(space, body), space.correlationId);
  }

  @Patch("categories/:categoryId")
  @RequireSpacePermission("book.manage")
  async updateCategory(@CurrentSpace() space: SpaceContext, @Param("categoryId", new ParseUUIDPipe()) categoryId: string, @Body() body: unknown) {
    return success(await this.books.updateCategory(space, categoryId, body), space.correlationId);
  }

  @Post("people")
  @RequireSpacePermission("book.record")
  async addPerson(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.books.addPerson(space, body), space.correlationId);
  }

  @Patch("people/:personId")
  @RequireSpacePermission("book.record")
  async updatePerson(@CurrentSpace() space: SpaceContext, @Param("personId", new ParseUUIDPipe()) personId: string, @Body() body: unknown) {
    return success(await this.books.updatePerson(space, personId, body), space.correlationId);
  }
}

/** A book's records (ADR-114). */
@Controller("api/v1/books/:spaceId")
@UseGuards(SpaceGuard)
export class BookEntriesController {
  constructor(
    @Inject(BookEntriesService) private readonly entries: BookEntriesService,
    @Inject(BookVoiceService) private readonly voice: BookVoiceService,
    @Inject(BookFilesService) private readonly files: BookFilesService,
    @Inject(BookConfirmationsService) private readonly links: BookConfirmationsService,
  ) {}

  /** Request confirmation on a Money Out record (ADR-117). The token comes back once, for the link. */
  @Post("entries/:entryId/confirmations")
  @RequireSpacePermission("space.confirmations.manage")
  async requestConfirmation(@CurrentSpace() space: SpaceContext, @Param("entryId", new ParseUUIDPipe()) entryId: string, @Body() body: unknown) {
    return success(await this.links.request(space, entryId, body), space.correlationId);
  }

  /** Proof added to a record that stands: receipts, invoices or photos already uploaded to the book (ADR-118). */
  @Post("entries/:entryId/proof")
  @HttpCode(200)
  @RequireSpacePermission("book.record")
  async addProof(@CurrentSpace() space: SpaceContext, @Param("entryId", new ParseUUIDPipe()) entryId: string, @Body() body: unknown) {
    return success(await this.entries.addProof(space, entryId, body), space.correlationId);
  }

  /** The book's confirmation links; `?waiting=1` for those still waiting for an answer. */
  @Get("confirmations")
  @RequireSpacePermission("space.confirmations.read")
  async confirmations(@CurrentSpace() space: SpaceContext, @Query("waiting") waiting?: string) {
    return success(await this.links.list(space, waiting === "1" || waiting === "true"), space.correlationId);
  }

  /** A spoken record, read into fields to check (ADR-116). The sound is never kept. */
  @Post("voice")
  @HttpCode(200)
  @RequireSpacePermission("book.record")
  async readVoice(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success({ reading: await this.voice.read(space, body) }, space.correlationId);
  }

  /** A voice note, Word, Excel or CSV file already uploaded, read into the records it lists (ADR-140). */
  @Post("files/:evidenceId/read")
  @HttpCode(200)
  @RequireSpacePermission("book.record")
  async readFile(@CurrentSpace() space: SpaceContext, @Param("evidenceId", new ParseUUIDPipe()) evidenceId: string) {
    return success({ reading: await this.files.read(space, evidenceId) }, space.correlationId);
  }

  @Get("entries")
  @RequireSpacePermission("book.read")
  async list(@CurrentSpace() space: SpaceContext, @Query() query: Record<string, string>) {
    return success(await this.entries.list(space, query), space.correlationId);
  }

  @Post("entries")
  @RequireSpacePermission("book.record")
  async create(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.entries.create(space, body), space.correlationId);
  }

  @Get("entries/:entryId")
  @RequireSpacePermission("book.read")
  async get(@CurrentSpace() space: SpaceContext, @Param("entryId", new ParseUUIDPipe()) entryId: string) {
    return success(await this.entries.get(space, entryId), space.correlationId);
  }

  @Post("entries/:entryId/correct")

  @ConfirmItsYou("correct_record")
  @HttpCode(200)
  @RequireSpacePermission("book.record")
  async correct(@CurrentSpace() space: SpaceContext, @Param("entryId", new ParseUUIDPipe()) entryId: string, @Body() body: unknown) {
    return success(await this.entries.correct(space, entryId, body), space.correlationId);
  }

  @Post("entries/:entryId/move")

  @ConfirmItsYou("move_record")
  @HttpCode(200)
  @RequireSpacePermission("book.correct")
  async move(@CurrentSpace() space: SpaceContext, @Param("entryId", new ParseUUIDPipe()) entryId: string, @Body() body: unknown) {
    return success(await this.entries.move(space, entryId, body), space.correlationId);
  }

  @Get("owed")
  @RequireSpacePermission("book.read")
  async owed(@CurrentSpace() space: SpaceContext) {
    return success(await this.entries.owed(space), space.correlationId);
  }
}
