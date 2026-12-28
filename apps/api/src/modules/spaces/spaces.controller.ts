import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { ThrottlerGuard } from "@nestjs/throttler";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "./space-context.js";
import { assertPersonSignIn, SpaceGuard } from "./space.guard.js";
import { SpaceEntitlementsService } from "./space-entitlements.service.js";
import { SpacesService } from "./spaces.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/** Books and groups the signed-in person belongs to, and their members (ADR-107). */
@Controller("api/v1")
export class SpacesController {
  constructor(
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Get("spaces")
  @UseGuards(SessionGuard)
  async list(@Req() req: AuthedRequest) {
    const identity = await this.person(req);
    const [items, features, myBooksPlan] = await Promise.all([
      this.spaces.listForUser(identity.userId),
      this.entitlements.features(identity.userId),
      this.entitlements.myBooksPlan(identity.userId),
    ]);
    // ADR-108: the pilot switches say which of My Books and Cooperatives this person sees.
    return success({ items, features, myBooksPlan: { code: myBooksPlan.code, name: myBooksPlan.name, limits: myBooksPlan.limits } }, req.correlationId ?? "unknown");
  }

  @Get("spaces/:spaceId/members")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.read")
  async members(@CurrentSpace() space: SpaceContext) {
    return success(await this.spaces.members(space), space.correlationId);
  }

  @Post("spaces/:spaceId/invites")
  @ConfirmItsYou("invite_to_space")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.manage")
  async invite(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success({ invite: await this.spaces.invite(space, body) }, space.correlationId);
  }

  @Post("spaces/:spaceId/invites/:inviteId/revoke")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.manage")
  async revoke(@CurrentSpace() space: SpaceContext, @Param("inviteId", new ParseUUIDPipe()) inviteId: string) {
    return success(await this.spaces.revokeInvite(space, inviteId), space.correlationId);
  }

  @Patch("spaces/:spaceId/members/:memberId")
  @ConfirmItsYou("change_staff")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.manage")
  async changeRole(@CurrentSpace() space: SpaceContext, @Param("memberId", new ParseUUIDPipe()) memberId: string, @Body() body: unknown) {
    return success({ member: await this.spaces.changeRole(space, memberId, body) }, space.correlationId);
  }

  @Post("spaces/:spaceId/members/:memberId/remove")
  @ConfirmItsYou("change_staff")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.manage")
  async remove(@CurrentSpace() space: SpaceContext, @Param("memberId", new ParseUUIDPipe()) memberId: string) {
    return success(await this.spaces.remove(space, memberId), space.correlationId);
  }

  /** Leaving a shared book or a group yourself. Its last owner can't leave it. */
  @Post("spaces/:spaceId/leave")
  @UseGuards(SpaceGuard)
  @RequireSpacePermission("space.members.read")
  async leave(@CurrentSpace() space: SpaceContext) {
    return success(await this.spaces.leave(space), space.correlationId);
  }

  /** What an invite link is for, shown before signing in. Rate-limited; the token is in the body, not the URL. */
  @Post("space-invites/peek")
  @UseGuards(ThrottlerGuard)
  async peek(@Body() body: unknown, @Req() req: AuthedRequest) {
    return success(await this.spaces.peekInvite(body), req.correlationId ?? "unknown");
  }

  @Post("space-invites/accept")
  @UseGuards(ThrottlerGuard, SessionGuard)
  async accept(@Body() body: unknown, @Req() req: AuthedRequest) {
    const identity = await this.person(req);
    const result = await this.spaces.acceptInvite(
      { userId: identity.userId, correlationId: req.correlationId ?? "unknown", ip: req.ip ?? null, userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 512) : null },
      body,
    );
    return success(result, req.correlationId ?? "unknown");
  }

  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity;
  }
}
