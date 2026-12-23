import { Module } from "@nestjs/common";
import { CreditsModule } from "../credits/credits.module.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { ShopDeviceService } from "./shop-device.service.js";
import { StaffLoginController } from "./staff-login.controller.js";
import { StaffLoginService } from "./staff-login.service.js";
import { ShopController, StaffController } from "./staff.controller.js";
import { StaffService } from "./staff.service.js";

@Module({
  imports: [TenantModule, EntitlementsModule, CreditsModule, NotificationsModule],
  controllers: [StaffController, ShopController, StaffLoginController],
  providers: [StaffService, ShopDeviceService, StaffLoginService, PermissionGuard],
  exports: [ShopDeviceService],
})
export class StaffModule {}
