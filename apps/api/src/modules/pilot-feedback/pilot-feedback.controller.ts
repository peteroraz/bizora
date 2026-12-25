import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { Request } from "express";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { assertPersonSignIn } from "../spaces/space.guard.js";
import { PilotFeedbackService } from "./pilot-feedback.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

/** The pilot's week-2 and week-4 question in My Books (ADR-129): the person's own, with or without a business. */
@Controller("api/v1/me/pilot-feedback")
@UseGuards(SessionGuard)
export class PilotFeedbackController {
  constructor(
    @Inject(PilotFeedbackService) private readonly feedback: PilotFeedbackService,
    @Inject(DB) private readonly db: AppDatabase,
  ) {}

  @Get()
  async due(@Req() req: AuthedRequest) {
    return success({ due: await this.feedback.due(await this.person(req)) }, req.correlationId ?? "me");
  }

  @Post()
  @HttpCode(200)
  async answer(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.feedback.answer(await this.person(req), body), req.correlationId ?? "me");
  }

  private async person(req: AuthedRequest) {
    const identity = req[AUTH_IDENTITY_KEY];
    if (!identity) throw new Error("Identity is missing");
    await assertPersonSignIn(this.db, identity);
    return identity.userId;
  }
}
