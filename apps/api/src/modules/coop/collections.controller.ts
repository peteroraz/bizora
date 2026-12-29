import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { CoopCollectionsService } from "./collections.service.js";

/** Recording contributions and checking them (ADR-136). */
@Controller("api/v1/groups/:spaceId/collections")
@UseGuards(SpaceGuard)
export class CoopCollectionsController {
  constructor(@Inject(CoopCollectionsService) private readonly collections: CoopCollectionsService) {}

  /** Works offline: the phone keeps it and sends it later; the same id is saved once. */
  @Post()
  @RequireSpacePermission("coop.collect")
  async record(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.collections.record(space, body), space.correlationId);
  }

  @Get()
  @RequireSpacePermission("coop.members.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("status") status?: string, @Query("memberId") memberId?: string, @Query("mine") mine?: string) {
    return success(await this.collections.list(space, { status, memberId, mine }), space.correlationId);
  }

  @Post(":collectionId/verify")
  @ConfirmItsYou("check_group_money")
  @RequireSpacePermission("coop.verify")
  async verify(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Body() body: unknown) {
    return success(await this.collections.verify(space, collectionId, body), space.correlationId);
  }

  @Post(":collectionId/reject")
  @RequireSpacePermission("coop.verify")
  async reject(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Body() body: unknown) {
    return success(await this.collections.reject(space, collectionId, body), space.correlationId);
  }

  @Post(":collectionId/reverse")
  @ConfirmItsYou("check_group_money")
  @RequireSpacePermission("coop.verify")
  async reverse(@CurrentSpace() space: SpaceContext, @Param("collectionId") collectionId: string, @Body() body: unknown) {
    return success(await this.collections.reverse(space, collectionId, body), space.correlationId);
  }
}
