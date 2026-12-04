import { Controller, Headers, HttpCode, Inject, Post } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { sameSecret } from "../../common/client-address.js";
import { ApiError } from "../../common/errors.js";
import { APP_ENV } from "../../tokens.js";
import { PlanReminderService } from "./plan-reminder.service.js";

export const CRON_HEADER = "x-bizora-cron";

/**
 * Jobs run by Cloud Scheduler (ADR-089). Not a business or staff sign-in: the caller shows the shared secret from
 * Secret Manager. Without CRON_SECRET (a developer's machine) the route does not exist.
 */
@Controller("api/internal/v1")
export class PlanReminderController {
  constructor(
    @Inject(PlanReminderService) private readonly reminders: PlanReminderService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Post("plan-reminders/run")
  @HttpCode(200)
  async run(@Headers(CRON_HEADER) secret: string | undefined) {
    if (!sameSecret(secret, this.env.CRON_SECRET)) throw new ApiError("NOT_FOUND", "Not found.", 404);
    return success(await this.reminders.run(), "cron");
  }
}
