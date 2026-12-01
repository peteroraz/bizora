import { Body, Controller, Delete, Get, Header, Inject, Param, Patch, Post, Put, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { Permission, success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { OnlinePublicService } from "./online-public.service.js";
import { OnlineService } from "./online.service.js";

/** The owner's Bizora Online screen (ADR-078). */
@Controller("api/v1/online")
@UseGuards(TenantGuard, PermissionGuard)
export class OnlineController {
  constructor(@Inject(OnlineService) private readonly online: OnlineService) {}

  @Get()
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async overview(@CurrentTenant() tenant: TenantContext) {
    return success({ online: await this.online.overview(tenant) }, tenant.correlationId);
  }

  @Put("settings")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async settings(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success({ settings: await this.online.saveSettings(tenant, body) }, tenant.correlationId);
  }

  @Get("candidates")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async candidates(@CurrentTenant() tenant: TenantContext, @Query("q") q?: string) {
    return success({ candidates: await this.online.candidates(tenant, typeof q === "string" ? q : "") }, tenant.correlationId);
  }

  @Post("listings")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async add(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success({ listing: await this.online.addListing(tenant, body) }, tenant.correlationId);
  }

  @Patch("listings/:id")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async update(@CurrentTenant() tenant: TenantContext, @Param("id") id: string, @Body() body: unknown) {
    return success({ listing: await this.online.updateListing(tenant, id, body) }, tenant.correlationId);
  }

  @Delete("listings/:id")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async remove(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return success({ listing: await this.online.removeListing(tenant, id) }, tenant.correlationId);
  }
}

/**
 * A business's storefront for the public. No sign-in. Not rate limited per caller: these pages are read by the web
 * server (and its image optimiser) on behalf of every visitor, and are cached, so a per-address limit would throttle
 * all visitors together. Writes from the public (enquiries) come in release 2 with their own limits.
 */
@Controller("api/v1/public/storefronts")
export class PublicStorefrontController {
  constructor(@Inject(OnlinePublicService) private readonly storefronts: OnlinePublicService) {}

  /** Listed here, before ":handle", so a business called "sitemap" cannot shadow it — handles cannot start with "_". */
  @Get("_sitemap")
  @Header("Cache-Control", "public, max-age=3600")
  async sitemap() {
    return success({ storefronts: await this.storefronts.forSearchEngines() }, "public");
  }

  @Get(":handle")
  @Header("Cache-Control", "public, max-age=60")
  async storefront(@Param("handle") handle: string) {
    return success({ storefront: await this.storefronts.storefront(handle) }, "public");
  }

  @Get(":handle/items/:slug")
  @Header("Cache-Control", "public, max-age=60")
  async item(@Param("handle") handle: string, @Param("slug") slug: string) {
    return success(await this.storefronts.item(handle, slug), "public");
  }

  /**
   * The URL carries the photo's version, so a changed photo gets a new URL. Kept for 10 minutes only, so a photo
   * stops showing soon after its storefront is taken down or the item is removed (ADR-078 addendum).
   */
  @Get(":handle/photos/:photoId")
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Content-Security-Policy", "default-src 'none'")
  @Header("Cache-Control", "public, max-age=600")
  async photo(@Param("handle") handle: string, @Param("photoId") photoId: string) {
    const photo = await this.storefronts.photo(handle, photoId);
    return new StreamableFile(photo.data, { type: photo.contentType, disposition: "inline", length: photo.data.length });
  }
}
