import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { COST_RATES, costRateSetSchema, fixedCostSchema, success } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { APP_ENV, DB } from "../../tokens.js";
import { decimalToMicros } from "../costs/cost-job.service.js";
import { CostJobService } from "../costs/cost-job.service.js";
import { CostReportService } from "../costs/cost-report.service.js";
import { MeterService } from "../costs/meter.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const reasonSchema = z.object({ reason: z.string().trim().min(3, "Say why.").max(300) });

/**
 * What running Bukzora costs (ADR-093): totals by day, week, month or year, Google's bill, other services, and each
 * business's activity. Super admins, finance and operations read; super admins and finance change the prices and
 * the fixed costs, each change in the staff log.
 */
@Controller("api/admin/v1/costs")
@UseGuards(AdminGuard)
export class AdminCostsController {
  constructor(
    @Inject(CostReportService) private readonly report: CostReportService,
    @Inject(CostJobService) private readonly job: CostJobService,
    @Inject(MeterService) private readonly meter: MeterService,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Get()
  @AdminCan("costs.read")
  async overview(@Query("period") period: string | undefined, @Query("ending") ending: string | undefined, @Req() req: AdminRequest) {
    await this.meter.flush();
    return success(await this.report.overview(period, ending), req.correlationId ?? "admin");
  }

  @Get("businesses/:tenantId")
  @AdminCan("costs.read")
  async business(@Param("tenantId") tenantId: string, @Query("period") period: string | undefined, @Query("ending") ending: string | undefined, @Req() req: AdminRequest) {
    await this.meter.flush();
    return success(await this.report.business(tenantId, period, ending), req.correlationId ?? "admin");
  }

  @Get("settings")
  @AdminCan("costs.read")
  async settings(@Req() req: AdminRequest) {
    return success(
      {
        rates: await this.report.rates(),
        units: Object.fromEntries(Object.entries(COST_RATES).map(([key, value]) => [key, value.unit])),
        fixed: await this.report.fixedList(),
        googleBill: { connected: Boolean(this.env.BILLING_EXPORT_TABLE && this.env.COST_PROJECT_ID), ...(await this.report.lastBillImport()) },
      },
      req.correlationId ?? "admin",
    );
  }

  /** A price from a day. Days from then are priced again from what was measured. */
  @Post("rates")
  @AdminCan("costs.manage")
  @HttpCode(201)
  async setRate(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const input = costRateSetSchema.parse(body);
    await this.db.execute(sql`
      INSERT INTO cost_rates (key, effective_from, usd, set_by, reason) VALUES (${input.key}, ${input.effectiveFrom}::date, ${input.usd}::numeric, ${admin.staffId}::uuid, ${input.reason})
      ON CONFLICT (key, effective_from) DO UPDATE SET usd = EXCLUDED.usd, set_by = EXCLUDED.set_by, reason = EXCLUDED.reason, created_at = now()`);
    await this.meter.flush();
    const repriced = await this.meter.reprice(input.effectiveFrom);
    await this.audit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "costs.rate_set", targetType: "cost_rate", targetId: null, reason: input.reason, metadata: { key: input.key, usd: input.usd, from: input.effectiveFrom, repriced } });
    return success({ rates: await this.report.rates(), repriced }, req.correlationId ?? "admin");
  }

  @Post("fixed")
  @AdminCan("costs.manage")
  @HttpCode(201)
  async addFixed(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const input = fixedCostSchema.parse(body);
    if (input.endsOn && input.endsOn < input.startsOn) throw new ApiError("VALIDATION_ERROR", "The end date is before the start date.", 400);
    const id = newId();
    await this.db.execute(sql`
      INSERT INTO cost_fixed (id, name, provider, monthly_micros, starts_on, ends_on, note, created_by)
      VALUES (${id}::uuid, ${input.name}, ${input.provider}, ${decimalToMicros(input.monthlyUsd).toString()}::bigint, ${input.startsOn}::date, ${input.endsOn}::date, ${input.note}, ${admin.staffId}::uuid)`);
    await this.audit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "costs.fixed_added", targetType: "cost_fixed", targetId: id, metadata: { name: input.name, monthlyUsd: input.monthlyUsd, provider: input.provider } });
    return success({ fixed: await this.report.fixedList() }, req.correlationId ?? "admin");
  }

  @Patch("fixed/:id")
  @AdminCan("costs.manage")
  async changeFixed(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const input = fixedCostSchema.parse(body);
    if (input.endsOn && input.endsOn < input.startsOn) throw new ApiError("VALIDATION_ERROR", "The end date is before the start date.", 400);
    const changed = await this.db.execute(sql`
      UPDATE cost_fixed SET name = ${input.name}, provider = ${input.provider}, monthly_micros = ${decimalToMicros(input.monthlyUsd).toString()}::bigint,
        starts_on = ${input.startsOn}::date, ends_on = ${input.endsOn}::date, note = ${input.note}
      WHERE id = ${id}::uuid RETURNING id`);
    if ((Array.isArray(changed) ? changed : ((changed as { rows?: unknown[] }).rows ?? [])).length === 0) throw new ApiError("NOT_FOUND", "That cost was not found.", 404);
    await this.audit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "costs.fixed_changed", targetType: "cost_fixed", targetId: id, metadata: { name: input.name, monthlyUsd: input.monthlyUsd, endsOn: input.endsOn } });
    return success({ fixed: await this.report.fixedList() }, req.correlationId ?? "admin");
  }

  @Delete("fixed/:id")
  @AdminCan("costs.manage")
  async removeFixed(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const { reason } = reasonSchema.parse(body);
    const removed = await this.db.execute(sql`DELETE FROM cost_fixed WHERE id = ${id}::uuid RETURNING name`);
    const rows = (Array.isArray(removed) ? removed : ((removed as { rows?: unknown[] }).rows ?? [])) as { name: string }[];
    if (rows.length === 0) throw new ApiError("NOT_FOUND", "That cost was not found.", 404);
    await this.audit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "costs.fixed_removed", targetType: "cost_fixed", targetId: id, reason, metadata: { name: rows[0]?.name } });
    return success({ fixed: await this.report.fixedList() }, req.correlationId ?? "admin");
  }

  /** Bring in Google's bill and today's storage now, rather than waiting for the night's run. */
  @Post("run")
  @AdminCan("costs.manage")
  @HttpCode(200)
  async run(@CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    try {
      const result = await this.job.run();
      await this.audit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "costs.run", targetType: "costs", targetId: null, metadata: result });
      return success(result, req.correlationId ?? "admin");
    } catch (error) {
      throw new ApiError("BILL_FAILED", `Google's bill could not be read: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}. Check the billing export settings.`, 502);
    }
  }
}
