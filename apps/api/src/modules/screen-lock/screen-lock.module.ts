import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { AuditModule } from "../audit/audit.module.js";
import { IdentityModule } from "../identity/identity.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { RbacModule } from "../rbac/rbac.module.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { ConfirmItsYouInterceptor } from "./confirm-its-you.js";
import { ScreenLockController, ScreenLockRuleController } from "./screen-lock.controller.js";
import { ScreenLockService } from "./screen-lock.service.js";

/** ADR-125: the Bukzora screen lock. */
@Module({
  imports: [TenantModule, RbacModule, IdentityModule, AuditModule, NotificationsModule],
  controllers: [ScreenLockController, ScreenLockRuleController],
  providers: [ScreenLockService, { provide: APP_INTERCEPTOR, useClass: ConfirmItsYouInterceptor }],
})
export class ScreenLockModule {}
