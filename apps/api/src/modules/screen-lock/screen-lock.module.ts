import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { RbacModule } from "../rbac/rbac.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { ScreenLockController, ScreenLockRuleController } from "./screen-lock.controller.js";
import { ScreenLockService } from "./screen-lock.service.js";

/** ADR-125: the Bukzora screen lock. */
@Module({
  imports: [TenantModule, RbacModule, IdentityModule, AuditModule],
  controllers: [ScreenLockController, ScreenLockRuleController],
  providers: [ScreenLockService],
})
export class ScreenLockModule {}
