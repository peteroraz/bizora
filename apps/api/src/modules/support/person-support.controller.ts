import { Body, Controller, Get, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { assertPersonSignIn } from "../spaces/space.guard.js";
import { SupportService } from "./support.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/**
 * Messages to Bukzora support from My Books (ADR-130): the person's own, with or without a business, never from a
 * shop phone. Each opens a case in the Admin support inbox; replies come back as a My Books notification.
 */
@Controller("api/v1/me/support/reports")
@UseGuards(SessionGuard)
export class PersonSupportController {
  constructor(
    @Inject(SupportService) private readonly support: SupportService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Post()
  async report(@Req() req: AuthedRequest, @Body() body: unknown) {
    const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;
    return success(await this.support.reportAsPerson(await this.person(req), body, userAgent), req.correlationId ?? "me");
  }

  @Get()
  async mine(@Req() req: AuthedRequest) {
    return success(await this.support.minePersonal(await this.person(req)), req.correlationId ?? "me");
  }

  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity.userId;
  }
}
