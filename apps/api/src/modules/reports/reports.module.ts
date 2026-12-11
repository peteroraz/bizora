import { Module } from "@nestjs/common";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { MoneyModule } from "../money/money.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { FinancialReportsService } from "./financial-reports.service.js";
import { ReportsController } from "./reports.controller.js";

/** Financial reports from the books (ADR-100). */
@Module({
  imports: [TenantModule, MoneyModule, EntitlementsModule],
  controllers: [ReportsController],
  providers: [FinancialReportsService, PermissionGuard],
})
export class ReportsModule {}
