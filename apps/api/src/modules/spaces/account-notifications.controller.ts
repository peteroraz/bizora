import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { AccountNotificationsService } from "./account-notifications.service.js";
import { assertPersonSignIn } from "./space.guard.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/** A person's own notifications and phone alerts for their books and groups (ADR-112), with or without a business. */
@Controller("api/v1/me")
@UseGuards(SessionGuard)
export class AccountNotificationsController {
  constructor(
    @Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Get("notifications")
  async list(@Req() req: AuthedRequest) {
    return success(await this.notifications.list(await this.person(req)), req.correlationId ?? "me");
  }

  @Post("notifications/read")
  @HttpCode(200)
  async read(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.notifications.markRead(await this.person(req), body), req.correlationId ?? "me");
  }

  @Get("push/key")
  async key(@Req() req: AuthedRequest) {
    await this.person(req);
    return success({ publicKey: this.notifications.publicKey() }, req.correlationId ?? "me");
  }

  @Post("push/subscriptions")
  @HttpCode(200)
  async subscribe(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.notifications.subscribe(await this.person(req), body), req.correlationId ?? "me");
  }

  @Delete("push/subscriptions")
  @HttpCode(200)
  async unsubscribe(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.notifications.unsubscribe(await this.person(req), body), req.correlationId ?? "me");
  }

  /** Shop phones and shop staff have no books or groups. */
  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity.userId;
  }
}
