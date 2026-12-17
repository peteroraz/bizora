import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { assertPersonSignIn, SpaceGuard } from "../spaces/space.guard.js";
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
