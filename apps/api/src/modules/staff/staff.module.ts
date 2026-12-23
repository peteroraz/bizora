import { Module } from "@nestjs/common";
import { CreditsModule } from "../credits/credits.module.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { ShopDeviceService } from "./shop-device.service.js";
import { ShopController, StaffController } from "./staff.controller.js";
import { StaffService } from "./staff.service.js";

@Module({
  imports: [TenantModule, EntitlementsModule, CreditsModule],
  controllers: [StaffController, ShopController],
  providers: [StaffService, ShopDeviceService, PermissionGuard],
  exports: [ShopDeviceService],
})
export class StaffModule {}
