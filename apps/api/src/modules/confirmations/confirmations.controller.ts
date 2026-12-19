import { randomBytes } from "node:crypto";
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { AppEnv } from "@bizora/config/env";
import { success } from "@bizora/contracts";
import type { Request, Response } from "express";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { APP_ENV, DB } from "../../tokens.js";
import { SessionService } from "../identity/session.service.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { assertPersonSignIn, SpaceGuard } from "../spaces/space.guard.js";
import { ConfirmationsService, type Visitor } from "./confirmations.service.js";

/** A first-party marker, so an acknowledgement can say an answer came from a browser seen before. Never shared. */
const SEEN_COOKIE = "bukzora_seen";
const PUBLIC_PATH = "/api/v1/public/confirmations";
const HINTS = ["sec-ch-ua", "sec-ch-ua-mobile", "sec-ch-ua-platform", "sec-ch-ua-model", "sec-ch-ua-platform-version"];

/** Links for records in a book or group (ADR-111). Making a link belongs to each record's own module. */
@Controller("api/v1/spaces/:spaceId/confirmations")
@UseGuards(SpaceGuard)
export class SpaceConfirmationsController {
  constructor(@Inject(ConfirmationsService) private readonly confirmations: ConfirmationsService) {}

  @Get()
  @RequireSpacePermission("space.confirmations.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("entityType") entityType: string, @Query("entityId", new ParseUUIDPipe()) entityId: string) {
    if (!entityType || entityType.length > 32) throw new ApiError("VALIDATION_FAILED", "Which record?", 400);
    return success(await this.confirmations.list(space, entityType, entityId), space.correlationId);
  }

  @Get(":confirmationId")
  @RequireSpacePermission("space.confirmations.read")
  async detail(@CurrentSpace() space: SpaceContext, @Param("confirmationId", new ParseUUIDPipe()) id: string) {
    return success(await this.confirmations.detail(space, id), space.correlationId);
  }

  @Post(":confirmationId/revoke")
  @RequireSpacePermission("space.confirmations.manage")
  async revoke(@CurrentSpace() space: SpaceContext, @Param("confirmationId", new ParseUUIDPipe()) id: string) {
    return success(await this.confirmations.revoke(space, id), space.correlationId);
  }
}

/**
 * The recipient's side (ADR-111): no sign-in, rate-limited, the token in the body (never in a URL the server logs).
 * The page never asks for a password, a code or money.
 */
@Controller("api/v1/public/confirmations")
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class PublicConfirmationsController {
  constructor(
    @Inject(ConfirmationsService) private readonly confirmations: ConfirmationsService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Post("peek")
  async peek(@Body() body: unknown, @Req() req: Request & { correlationId?: string }, @Res({ passthrough: true }) res: Response) {
    if (!this.seen(req)) {
      res.cookie(SEEN_COOKIE, randomBytes(16).toString("base64url"), { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: "lax", path: PUBLIC_PATH, maxAge: 365 * 86_400_000 });
    }
    res.setHeader("Cache-Control", "no-store");
    return success(await this.confirmations.peek(body), req.correlationId ?? "public");
  }

  @Post("answer")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async answer(@Body() body: unknown, @Req() req: Request & { correlationId?: string }) {
    return success(await this.confirmations.answer(body, await this.visitor(req)), req.correlationId ?? "public");
  }

  /** The receipt the sender chose to show on this link (ADR-117). Never cached; nothing else of the book. */
  @Post("receipt")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async receipt(@Body() body: unknown, @Res() res: Response) {
    const file = await this.confirmations.receipt(body);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(file.bytes);
  }

  @Post("report")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async report(@Body() body: unknown, @Req() req: Request & { correlationId?: string }) {
    return success(await this.confirmations.report(body, req.ip ?? null), req.correlationId ?? "public");
  }

  private seen(req: Request) {
    const value = (req as Request & { cookies?: Record<string, string> }).cookies?.[SEEN_COOKIE];
    return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null;
  }

  /** What the server itself sees: address, browser, and whether the person is signed in with their own account. */
  private async visitor(req: Request): Promise<Visitor> {
    let signedInUserId: string | null = null;
    try {
      const identity = await this.sessions.requireIdentity(req);
      await assertPersonSignIn(this.db, identity);
      signedInUserId = identity.userId;
    } catch {
      // Not signed in, or on a shop phone: the answer is by link, which is fine.
    }
    const header = (name: string) => {
      const value = req.headers[name];
      return typeof value === "string" ? value.slice(0, 200) : null;
    };
    const clientHints = Object.fromEntries(HINTS.flatMap((name) => (header(name) ? [[name, header(name) as string]] : [])));
    return { ip: req.ip ?? null, userAgent: header("user-agent"), acceptLanguage: header("accept-language"), clientHints, seenBeforeId: this.seen(req), signedInUserId };
  }
}
