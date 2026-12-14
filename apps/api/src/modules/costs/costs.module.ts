import { Controller, Global, Headers, HttpCode, Inject, Module, Post } from "@nestjs/common";
import { success } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { sameSecret } from "../../common/client-address.js";
import { ApiError } from "../../common/errors.js";
import { APP_ENV } from "../../tokens.js";
import { CRON_HEADER } from "../plan-reminders/plan-reminder.controller.js";
import { CostJobService } from "./cost-job.service.js";
import { CostReportService } from "./cost-report.service.js";
import { BigQueryBillSource, FixedGoogleBill, GOOGLE_BILL_SOURCE } from "./google-bill.js";
import { MeterService } from "./meter.service.js";

/** The daily cost job (ADR-093), run by Cloud Scheduler with the shared secret, as the plan reminders are. */
@Controller("api/internal/v1")
export class CostJobController {
  constructor(
    @Inject(CostJobService) private readonly job: CostJobService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Post("costs/run")
  @HttpCode(200)
  async run(@Headers(CRON_HEADER) secret: string | undefined) {
    if (!sameSecret(secret, this.env.CRON_SECRET)) throw new ApiError("NOT_FOUND", "Not found.", 404);
    return success(await this.job.run(), "cron");
  }
}

/** What running Bukzora costs (ADR-093). Global, so any part of the API can count what it does. */
@Global()
@Module({
  controllers: [CostJobController],
  providers: [
    MeterService,
    CostJobService,
    CostReportService,
    {
      provide: GOOGLE_BILL_SOURCE,
      inject: [APP_ENV],
      useFactory: (env: AppEnv) =>
        env.BILLING_EXPORT_TABLE && env.COST_PROJECT_ID
          ? new BigQueryBillSource({ table: env.BILLING_EXPORT_TABLE, location: env.BILLING_EXPORT_LOCATION ?? "EU", project: env.COST_PROJECT_ID })
          : new FixedGoogleBill(),
    },
  ],
  exports: [MeterService, CostJobService, CostReportService, GOOGLE_BILL_SOURCE],
})
export class CostsModule {}
