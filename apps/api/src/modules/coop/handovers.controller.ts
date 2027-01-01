import { Body, Controller, Get, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { CoopHandoversService } from "./handovers.service.js";

/** Hand-overs from collectors and the treasurer, confirmed by someone else (ADR-141). */
@Controller("api/v1/groups/:spaceId/handovers")
@UseGuards(SpaceGuard)
export class CoopHandoversController {
  constructor(@Inject(CoopHandoversService) private readonly handovers: CoopHandoversService) {}

  /** Works offline: the phone keeps it and sends it later; the same id is saved once. */
  @Post()
  @RequireSpacePermission("coop.collect")
  async record(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.handovers.record(space, body), space.correlationId);
  }

  @Get()
  @RequireSpacePermission("coop.members.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("status") status?: string, @Query("mine") mine?: string) {
    return success(await this.handovers.list(space, { status, mine }), space.correlationId);
  }

  @Post(":handoverId/confirm")
  @ConfirmItsYou("check_group_money")
  @RequireSpacePermission("coop.verify")
  async confirm(@CurrentSpace() space: SpaceContext, @Param("handoverId") handoverId: string, @Body() body: unknown) {
    return success(await this.handovers.confirm(space, handoverId, body), space.correlationId);
  }

  @Post(":handoverId/reject")
  @RequireSpacePermission("coop.verify")
  async reject(@CurrentSpace() space: SpaceContext, @Param("handoverId") handoverId: string, @Body() body: unknown) {
    return success(await this.handovers.reject(space, handoverId, body), space.correlationId);
  }

  @Post(":handoverId/reverse")
  @ConfirmItsYou("check_group_money")
  @RequireSpacePermission("coop.verify")
  async reverse(@CurrentSpace() space: SpaceContext, @Param("handoverId") handoverId: string, @Body() body: unknown) {
    return success(await this.handovers.reverse(space, handoverId, body), space.correlationId);
  }
}
