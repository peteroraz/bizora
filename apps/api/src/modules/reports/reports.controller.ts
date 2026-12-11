import { Controller, Get, Header, Inject, Query, Req, Res, UseGuards } from "@nestjs/common";
import { FINANCIAL_REPORTS, Permission, success } from "@bizora/contracts";
import { ApiError } from "../../common/errors.js";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { assertReportPeriod, FinancialReportsService } from "./financial-reports.service.js";

/** Financial reports (ADR-100), for whoever may see profit: owners, administrators, managers, accountants, auditors. */
@Controller("api/v1/reports")
@UseGuards(TenantGuard, PermissionGuard)
@RequirePermissions(Permission.REPORTS_PROFIT_READ)
export class ReportsController {
  constructor(@Inject(FinancialReportsService) private readonly reports: FinancialReportsService) {}

  @Get("access")
  async access(@CurrentTenant() tenant: TenantContext) {
    return success(await this.reports.access(tenant), tenant.correlationId);
  }

  @Get("profit-and-loss")
  async profitAndLoss(@CurrentTenant() tenant: TenantContext, @Query("period") period?: string, @Query("date") date?: string, @Query("branchId") branchId?: string) {
    assertReportPeriod(period);
    return success(await this.reports.profitAndLoss(tenant, { ...(period ? { period } : {}), ...(date ? { date } : {}), ...(branchId ? { branchId } : {}) }), tenant.correlationId);
  }

  @Get("balance-sheet")
  async balanceSheet(@CurrentTenant() tenant: TenantContext, @Query("date") date?: string) {
    return success(await this.reports.balanceSheet(tenant, { ...(date ? { date } : {}) }), tenant.correlationId);
  }

  @Get("cash-flow")
  async cashFlow(@CurrentTenant() tenant: TenantContext, @Query("period") period?: string, @Query("date") date?: string) {
    assertReportPeriod(period);
    return success(await this.reports.cashFlow(tenant, { ...(period ? { period } : {}), ...(date ? { date } : {}) }), tenant.correlationId);
  }

  @Get("ageing")
  async ageing(@CurrentTenant() tenant: TenantContext) {
    return success(await this.reports.ageing(tenant), tenant.correlationId);
  }

  @Get("stock-value")
  async stockValue(@CurrentTenant() tenant: TenantContext, @Query("branchId") branchId?: string) {
    return success(await this.reports.stockValue(tenant, { ...(branchId ? { branchId } : {}) }), tenant.correlationId);
  }

  /** Each report as a spreadsheet: /api/v1/reports/profit-and-loss.csv, and so on. */
  @Get(["profit-and-loss.csv", "balance-sheet.csv", "cash-flow.csv", "ageing.csv", "stock-value.csv"])
  @Header("Content-Type", "text/csv; charset=utf-8")
  async csv(
    @CurrentTenant() tenant: TenantContext,
    @Req() request: { path: string },
    @Res({ passthrough: true }) response: { setHeader: (name: string, value: string) => void },
    @Query("period") period?: string,
    @Query("date") date?: string,
    @Query("branchId") branchId?: string,
  ) {
    const report = request.path.split("/").pop()?.replace(/\.csv$/, "") ?? "";
    if (!(FINANCIAL_REPORTS as readonly string[]).includes(report)) throw new ApiError("NOT_FOUND", "That report does not exist.", 404);
    assertReportPeriod(period);
    const file = await this.reports.csv(tenant, report, { ...(period ? { period } : {}), ...(date ? { date } : {}), ...(branchId ? { branchId } : {}) });
    response.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return file.text;
  }
}
