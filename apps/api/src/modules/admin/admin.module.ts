import { AdminBillingReportsController } from "./admin-billing-reports.controller.js";
import { AdminCostsController } from "./admin-costs.controller.js";
import { AdminZoraController } from "./admin-zora.controller.js";
import { ZoraModule } from "../zora/zora.module.js";
import { AdminUpgradesService } from "./admin-upgrades.service.js";
import { StaffInboxModule } from "../staff-inbox/staff-inbox.module.js";
import { AdminBillingReportsService } from "./admin-billing-reports.service.js";
import { AdminBillingController, AdminPlanRequestsController } from "./admin-billing.controller.js";
import { AdminPlanRequestsService } from "./admin-plan-requests.service.js";
import { AdminBillingService } from "./admin-billing.service.js";
import { AdminCasesController } from "./admin-cases.controller.js";
import { AdminCasesService } from "./admin-cases.service.js";
import { AdminSupportToolsController } from "./admin-support-tools.controller.js";
import { AdminSupportToolsService } from "./admin-support-tools.service.js";
import { Module } from "@nestjs/common";
import { CreditsModule } from "../credits/credits.module.js";
import { SpacesModule } from "../spaces/spaces.module.js";
import { AdminSpacePlansController } from "./admin-space-plans.controller.js";
import { AdminSpacePlansService } from "./admin-space-plans.service.js";
import { CustomersModule } from "../customers/customer.module.js";
import { DebtorsModule } from "../debtors/debtors.module.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { MoneyModule } from "../money/money.module.js";
import { SalesModule } from "../sales/sales.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { AdminBusinessController } from "./admin-business.controller.js";
import { AdminLimitsService } from "./admin-limits.service.js";
import { AdminRecordsService } from "./admin-records.service.js";
import { SupportActivityController } from "./support-activity.controller.js";
import { RbacModule } from "../rbac/rbac.module.js";
import { StaffModule } from "../staff/staff.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { AdminMeasuresService } from "./admin-measures.service.js";
import { AdminMyBooksMeasuresService } from "./admin-my-books-measures.service.js";
import { AdminLifecycleService } from "./admin-lifecycle.service.js";
import { AdminStorefrontService } from "./admin-storefront.service.js";
import { AdminMessagesService } from "./admin-messages.service.js";
import { BillingModule } from "../billing/billing.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { AdminAuthController } from "./admin-auth.controller.js";
import { AdminDirectoryService } from "./admin-directory.service.js";
import { AdminGuard } from "./admin.guard.js";
import { AdminController } from "./admin.controller.js";
import { AdminSessionService } from "./admin-session.service.js";
import { AdminStaffController } from "./admin-staff.controller.js";
import { AdminStaffService } from "./admin-staff.service.js";

/** The Admin portal's API (ADR-037), under /api/admin/v1, with its own sign-in, guard and audit log. */
@Module({
  imports: [BillingModule, NotificationsModule, IdentityModule, RbacModule, StaffModule, TenantModule, EntitlementsModule, SalesModule, InventoryModule, CustomersModule, DebtorsModule, MoneyModule, ZoraModule, StaffInboxModule, SpacesModule, CreditsModule],
  controllers: [AdminCostsController, AdminZoraController, AdminBillingReportsController, AdminBillingController, AdminPlanRequestsController, AdminCasesController, AdminSupportToolsController, AdminAuthController, AdminController, AdminStaffController, AdminBusinessController, SupportActivityController, AdminSpacePlansController],
  providers: [AdminBillingReportsService, AdminBillingService, AdminPlanRequestsService, AdminUpgradesService, AdminCasesService, AdminSupportToolsService, AdminLifecycleService, AdminStorefrontService, AdminMessagesService, AdminMeasuresService, AdminMyBooksMeasuresService, AdminAuditService, AdminSessionService, AdminDirectoryService, AdminStaffService, AdminRecordsService, AdminLimitsService, AdminGuard, PermissionGuard, AdminSpacePlansService],
})
export class AdminModule {}
