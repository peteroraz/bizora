import { Body, Controller, Get, Inject, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { assertPersonSignIn, SpaceGuard } from "../spaces/space.guard.js";
import { GroupsService } from "./groups.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/** A person's groups: starting one and listing them (ADR-131). */
@Controller("api/v1/groups")
@UseGuards(SessionGuard)
export class GroupsController {
  constructor(
    @Inject(GroupsService) private readonly groups: GroupsService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    const identity = await this.person(req);
    return success(await this.groups.list(identity.userId), req.correlationId ?? "groups");
  }

  @Post()
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const identity = await this.person(req);
    const ua = req.headers["user-agent"];
    return success(
      await this.groups.create({ userId: identity.userId, correlationId: req.correlationId ?? "groups", ip: req.ip ?? null, userAgent: typeof ua === "string" ? ua.slice(0, 512) : null }, body),
      req.correlationId ?? "groups",
    );
  }

  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity;
  }
}

/** One group: its profile and rules (ADR-131). */
@Controller("api/v1/groups/:spaceId")
@UseGuards(SpaceGuard)
export class GroupController {
  constructor(@Inject(GroupsService) private readonly groups: GroupsService) {}

  @Get()
  @RequireSpacePermission("coop.read")
  async get(@CurrentSpace() space: SpaceContext) {
    return success(await this.groups.get(space), space.correlationId);
  }

  @Patch()
  @RequireSpacePermission("coop.profile.manage")
  async update(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.groups.update(space, body), space.correlationId);
  }

  /** The rules decide what everyone owes: changing them asks the owner to confirm it's them (ADR-126). */
  @Post("rules")
  @RequireSpacePermission("coop.rules.manage")
  @ConfirmItsYou("change_group_rules")
  async changeRules(@CurrentSpace() space: SpaceContext, @Body() body: unknown) {
    return success(await this.groups.changeRules(space, body), space.correlationId);
  }
}
