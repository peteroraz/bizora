import { Controller, Get, Header, Inject, Query, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { AdminBillingReportsService } from "./admin-billing-reports.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, requestMeta, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

/** Ending soon and the payments report (ADR-089). Finance and super admins. */
@Controller("api/admin/v1/billing")
@UseGuards(AdminGuard)
export class AdminBillingReportsController {
  constructor(@Inject(AdminBillingReportsService) private readonly reports: AdminBillingReportsService) {}

  @Get("ending-soon")
  @AdminCan("billing.read")
  async endingSoon(@Query("days") days: string | undefined, @Req() req: AdminRequest) {
    return success(await this.reports.endingSoon(Number(days ?? 14)), req.correlationId ?? "admin");
  }

  @Get("payments")
  @AdminCan("billing.read")
  async payments(@Query("from") from: string | undefined, @Query("to") to: string | undefined, @Req() req: AdminRequest) {
    return success(await this.reports.payments(from, to), req.correlationId ?? "admin");
  }

  @Get("payments.csv")
  @AdminCan("billing.read")
  @Header("Cache-Control", "no-store")
  async paymentsCsv(@Query("from") from: string | undefined, @Query("to") to: string | undefined, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const { csv, fileName } = await this.reports.paymentsCsv(from, to, { staffId: admin.staffId, staffEmail: admin.email, ip: requestMeta(req).ip });
    const data = Buffer.from(csv, "utf8");
    return new StreamableFile(data, { type: "text/csv; charset=utf-8", disposition: `attachment; filename="${fileName}"`, length: data.length });
  }
}
