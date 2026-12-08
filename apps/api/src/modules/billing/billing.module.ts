import { Module } from "@nestjs/common";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { RbacModule } from "../rbac/rbac.module.js";
import { StaffInboxModule } from "../staff-inbox/staff-inbox.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { PlanController } from "./plan.controller.js";
import { PlanRequestService } from "./plan-request.service.js";

/** Upgrade requests, offers and receipts on the business side (ADR-088). The Admin side is in AdminBillingService. */
@Module({
  imports: [TenantModule, RbacModule, EntitlementsModule, StaffInboxModule],
  controllers: [PlanController],
  providers: [PlanRequestService],
  exports: [PlanRequestService],
})
export class BillingModule {}
