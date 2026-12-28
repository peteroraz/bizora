import { Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { sameSecret } from "../../common/client-address.js";
import { ApiError } from "../../common/errors.js";
import { APP_ENV } from "../../tokens.js";
import { CRON_HEADER } from "../plan-reminders/plan-reminder.controller.js";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { CoopRoundsService } from "./rounds.service.js";

/** A group's rounds, what each member owes, and arrears (ADR-134). Every officer sees them. */
@Controller("api/v1/groups/:spaceId")
@UseGuards(SpaceGuard)
export class CoopRoundsController {
  constructor(@Inject(CoopRoundsService) private readonly rounds: CoopRoundsService) {}

  @Get("rounds")
  @RequireSpacePermission("coop.members.read")
  async list(@CurrentSpace() space: SpaceContext, @Query("before") before?: string) {
    return success(await this.rounds.list(space, { before }), space.correlationId);
  }

  @Get("rounds/:roundId")
  @RequireSpacePermission("coop.members.read")
  async get(@CurrentSpace() space: SpaceContext, @Param("roundId") roundId: string) {
    return success(await this.rounds.get(space, roundId), space.correlationId);
  }

  @Get("arrears")
  @RequireSpacePermission("coop.members.read")
  async arrears(@CurrentSpace() space: SpaceContext) {
    return success(await this.rounds.arrears(space), space.correlationId);
  }
}

/**
 * The daily job (Cloud Scheduler, ADR-134): makes every group's rounds that fell due, even for groups nobody opened.
 * The caller shows the shared cron secret; without CRON_SECRET (a developer's machine) the route does not exist.
 */
@Controller("api/internal/v1")
export class CoopRoundsJobController {
  constructor(
    @Inject(CoopRoundsService) private readonly rounds: CoopRoundsService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Post("group-rounds/run")
  @HttpCode(200)
  async run(@Headers(CRON_HEADER) secret: string | undefined) {
    if (!sameSecret(secret, this.env.CRON_SECRET)) throw new ApiError("NOT_FOUND", "Not found.", 404);
    return success(await this.rounds.catchUpAll(), "cron");
  }
}
