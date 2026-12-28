import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from "@nestjs/common";
import { UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { CoopMembersService } from "./members.service.js";

/** A group's members and officers (ADR-132). */
@Controller("api/v1/groups/:spaceId")
@UseGuards(SpaceGuard)
export class CoopMembersController {
  constructor(@Inject(CoopMembersService) private readonly members: CoopMembersService) {}

  @Get("members")
  @RequireSpacePermission("coop.members.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("status") status?: string, @Query("q") q?: string) {
    return success(await this.members.list(space, { status, q }), space.correlationId);
  }

  @Post("members")
  @RequireSpacePermission("coop.members.manage")
  async add(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.members.add(space, body), space.correlationId);
  }

  @Post("members/import")
  @RequireSpacePermission("coop.members.manage")
  async import(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.members.import(space, body), space.correlationId);
  }

  @Get("members/:memberId")
  @RequireSpacePermission("coop.members.read")
  async get(@CurrentSpace() space: SpaceContext, @Param("memberId") memberId: string) {
    return success(await this.members.get(space, memberId), space.correlationId);
  }

  @Patch("members/:memberId")
  @RequireSpacePermission("coop.members.manage")
  async update(@CurrentSpace() space: SpaceContext, @Param("memberId") memberId: string, @Body() body: unknown) {
    return success(await this.members.update(space, memberId, body), space.correlationId);
  }

  @Get("officers")
  @RequireSpacePermission("coop.read")
  async officers(@CurrentSpace() space: SpaceContext) {
    return success(await this.members.officers(space), space.correlationId);
  }

  @Patch("officers/:officerId")
  @ConfirmItsYou("change_staff")
  @RequireSpacePermission("space.members.manage")
  async changeOfficer(@CurrentSpace() space: SpaceContext, @Param("officerId") officerId: string, @Body() body: unknown) {
    return success(await this.members.changeOfficerRole(space, officerId, body), space.correlationId);
  }

  @Post("officers/invites")
  @ConfirmItsYou("invite_to_space")
  @RequireSpacePermission("space.members.manage")
  async invite(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.members.inviteOfficer(space, body), space.correlationId);
  }
}
