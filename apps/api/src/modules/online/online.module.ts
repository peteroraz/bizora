import { Module } from "@nestjs/common";
import { BrandingModule } from "../branding/branding.module.js";
import { EntitlementsModule } from "../entitlements/entitlements.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { EnquiryController, OnlineController, OnlineOrderController, PublicStorefrontController } from "./online.controller.js";
import { OnlineEnquiryService } from "./online-enquiry.service.js";
import { OnlineHomePhotoService } from "./online-home-photos.service.js";
import { OnlineOrderService } from "./online-order.service.js";
import { OnlinePublicService } from "./online-public.service.js";
import { OnlineService } from "./online.service.js";
import { PaymentAccountService } from "./payment-account.service.js";

@Module({
  imports: [TenantModule, BrandingModule, NotificationsModule, EntitlementsModule],
  controllers: [OnlineController, PublicStorefrontController, EnquiryController, OnlineOrderController],
  providers: [OnlineService, OnlinePublicService, OnlineHomePhotoService, OnlineEnquiryService, OnlineOrderService, PaymentAccountService, PermissionGuard],
  exports: [OnlineService],
})
export class OnlineModule {}
