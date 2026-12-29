import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { CoopPenaltiesService } from "./penalties.service.js";

/** Penalties as charges (ADR-137). */
@Controller("api/v1/groups/:spaceId/penalties")
@UseGuards(SpaceGuard)
export class CoopPenaltiesController {
  constructor(@Inject(CoopPenaltiesService) private readonly penalties: CoopPenaltiesService) {}

  @Get()
  @RequireSpacePermission("coop.members.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("memberId") memberId?: string) {
    return success(await this.penalties.list(space, { memberId }), space.correlationId);
  }

  @Post()
  @ConfirmItsYou("group_penalty")
  @RequireSpacePermission("coop.verify")
  async add(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.penalties.add(space, body), space.correlationId);
  }

  @Post(":penaltyId/waive")
  @ConfirmItsYou("group_penalty")
  @RequireSpacePermission("coop.verify")
  async waive(@CurrentSpace() space: SpaceContext, @Param("penaltyId") penaltyId: string, @Body() body: unknown) {
    return success(await this.penalties.waive(space, penaltyId, body), space.correlationId);
  }

  @Post(":penaltyId/decline")
  @RequireSpacePermission("coop.verify")
  async decline(@CurrentSpace() space: SpaceContext, @Param("penaltyId") penaltyId: string, @Body() body: unknown) {
    return success(await this.penalties.decline(space, penaltyId, body), space.correlationId);
  }
}
