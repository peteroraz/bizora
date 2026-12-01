import { Module } from "@nestjs/common";
import { BrandingModule } from "../branding/branding.module.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { TenantModule } from "../tenant/tenant.module.js";
import { OnlineController, PublicStorefrontController } from "./online.controller.js";
import { OnlineHomePhotoService } from "./online-home-photos.service.js";
import { OnlinePublicService } from "./online-public.service.js";
import { OnlineService } from "./online.service.js";

@Module({
  imports: [TenantModule, BrandingModule],
  controllers: [OnlineController, PublicStorefrontController],
  providers: [OnlineService, OnlinePublicService, OnlineHomePhotoService, PermissionGuard],
  exports: [OnlineService],
})
export class OnlineModule {}
