import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { BookCollectionsService } from "./book-collections.service.js";

/**
 * My Books lists and collections (ADR-143). Owners and editors make them (book.collect); anyone who can read the book
 * sees them. Payments are recorded as Money in records (POST /entries with collectionDueId), like any other record.
 */
@Controller("api/v1/books/:spaceId")
@UseGuards(SpaceGuard)
export class BookCollectionsController {
  constructor(@Inject(BookCollectionsService) private readonly collections: BookCollectionsService) {}

  @Get("lists")
  @RequireSpacePermission("book.read")
  async lists(@CurrentSpace() space: SpaceContext) {
    return success(await this.collections.lists(space), space.correlationId);
  }

  @Post("lists")
  @RequireSpacePermission("book.collect")
  async createList(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.collections.createList(space, body), space.correlationId);
  }

  @Get("lists/:listId")
  @RequireSpacePermission("book.read")
  async list(@CurrentSpace() space: SpaceContext, @Param("listId") listId: string) {
    return success({ list: await this.collections.list(space, listId) }, space.correlationId);
  }

  @Patch("lists/:listId")
  @RequireSpacePermission("book.collect")
  async rename(@CurrentSpace() space: SpaceContext, @Param("listId") listId: string, @Body() body: unknown) {
    return success(await this.collections.renameList(space, listId, body), space.correlationId);
  }

  @Post("lists/:listId/people")
  @HttpCode(200)
  @RequireSpacePermission("book.collect")
  async add(@CurrentSpace() space: SpaceContext, @Param("listId") listId: string, @Body() body: unknown) {
    return success(await this.collections.addToList(space, listId, body), space.correlationId);
  }

  /** A CSV, Excel or Word file already uploaded to the book (POST /api/v1/spaces/:spaceId/evidence). */
  @Post("lists/:listId/files/:evidenceId")
  @HttpCode(200)
  @RequireSpacePermission("book.collect")
  async addFromFile(@CurrentSpace() space: SpaceContext, @Param("listId") listId: string, @Param("evidenceId", new ParseUUIDPipe()) evidenceId: string, @Query("dryRun") dryRun?: string) {
    return success(await this.collections.addFromFile(space, listId, evidenceId, dryRun === "1" || dryRun === "true"), space.correlationId);
  }

  @Delete("lists/:listId/people/:personId")
  @RequireSpacePermission("book.collect")
  async remove(@CurrentSpace() space: SpaceContext, @Param("listId") listId: string, @Param("personId", new ParseUUIDPipe()) personId: string) {
    return success(await this.collections.removeFromList(space, listId, personId), space.correlationId);
  }

  @Get("collections")
  @RequireSpacePermission("book.read")
  async all(@CurrentSpace() space: SpaceContext) {
    return success(await this.collections.collections(space), space.correlationId);
  }

  @Post("collections")
  @RequireSpacePermission("book.collect")
  async create(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.collections.createCollection(space, body), space.correlationId);
  }

  @Get("collections/:collectionId")
  @RequireSpacePermission("book.read")
  async one(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Query("period") period?: string) {
    return success({ collection: await this.collections.collection(space, collectionId, { period }) }, space.correlationId);
  }

  @Patch("collections/:collectionId/dues/:dueId")
  @RequireSpacePermission("book.collect")
  async due(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Param("dueId", new ParseUUIDPipe()) dueId: string, @Body() body: unknown) {
    return success(await this.collections.setDue(space, collectionId, dueId, body), space.correlationId);
  }

  @Post("collections/:collectionId/close")
  @HttpCode(200)
  @RequireSpacePermission("book.collect")
  async close(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Body() body: unknown) {
    return success(await this.collections.close(space, collectionId, body), space.correlationId);
  }
}
