import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Patch, Post, Put, Query, StreamableFile, UseGuards } from "@nestjs/common";
import { ONLINE_ADD_ALL_KINDS, Permission, success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { OnlineHomePhotoService } from "./online-home-photos.service.js";
import { OnlineEnquiryService } from "./online-enquiry.service.js";
import { OnlineOrderService } from "./online-order.service.js";
import { OnlinePublicService } from "./online-public.service.js";
import { OnlineService } from "./online.service.js";
import { PaymentAccountService } from "./payment-account.service.js";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";

/** The owner's Bukzora Online screen (ADR-078). */
@Controller("api/v1/online")
@UseGuards(TenantGuard, PermissionGuard)
export class OnlineController {
  constructor(
    @Inject(OnlineService) private readonly online: OnlineService,
    @Inject(OnlineHomePhotoService) private readonly homePhotos: OnlineHomePhotoService,
    @Inject(PaymentAccountService) private readonly paymentAccounts: PaymentAccountService,
  ) {}

  /** ADR-142: the account customers pay into, and a change waiting to take effect. */
  @Get("payment-account")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async paymentAccount(@CurrentTenant() tenant: TenantContext) {
    return success({ paymentAccount: await this.paymentAccounts.view(tenant) }, tenant.correlationId);
  }

  /** The owner only. The first account shows at once; a change waits 24 hours. */
  @Put("payment-account")
  @ConfirmItsYou("change_payment_details", { href: () => "/app/online" })
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async setPaymentAccount(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.paymentAccounts.set(tenant, body), tenant.correlationId);
  }

  @Delete("payment-account")
  @ConfirmItsYou("change_payment_details", { href: () => "/app/online" })
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async removePaymentAccount(@CurrentTenant() tenant: TenantContext) {
    return success(await this.paymentAccounts.remove(tenant), tenant.correlationId);
  }

  /** Cancelling a waiting change is always safe, so it asks nothing more. */
  @Post("payment-account/cancel")
  @HttpCode(200)
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async cancelPaymentAccount(@CurrentTenant() tenant: TenantContext) {
    return success(await this.paymentAccounts.cancel(tenant), tenant.correlationId);
  }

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
  async candidates(@CurrentTenant() tenant: TenantContext, @Query("q") q?: string, @Query("kind") kind?: string) {
    const which = ONLINE_ADD_ALL_KINDS.find((entry) => entry === kind) ?? "all";
    const found = await this.online.candidates(tenant, typeof q === "string" ? q : "", which);
    return success({ candidates: found.items, total: found.total }, tenant.correlationId);
  }

  /** ADR-079: add everything the search finds, of one kind or all. */
  @Post("listings/add-all")
  @HttpCode(200)
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async addAll(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.online.addAll(tenant, body), tenant.correlationId);
  }

  @Post("home-photos")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async addHomePhoto(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success({ items: await this.homePhotos.add(tenant, body) }, tenant.correlationId);
  }

  @Get("home-photos/:id")
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Content-Security-Policy", "default-src 'none'")
  @Header("Cache-Control", "private, max-age=600")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async homePhoto(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    const photo = await this.homePhotos.read(tenant, id);
    return new StreamableFile(photo.data, { type: photo.contentType, disposition: "inline", length: photo.data.length });
  }

  @Post("home-photos/:id/first")
  @HttpCode(200)
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async firstHomePhoto(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return success({ items: await this.homePhotos.makeFirst(tenant, id) }, tenant.correlationId);
  }

  @Delete("home-photos/:id")
  @RequirePermissions(Permission.ONLINE_MANAGE)
  async removeHomePhoto(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    return success({ items: await this.homePhotos.remove(tenant, id) }, tenant.correlationId);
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
  constructor(
    @Inject(OnlinePublicService) private readonly storefronts: OnlinePublicService,
    @Inject(OnlineEnquiryService) private readonly enquiries: OnlineEnquiryService,
    @Inject(OnlineOrderService) private readonly orders: OnlineOrderService,
  ) {}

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

  /** A welcome-page photo. Its address carries its version; kept 10 minutes, as product photos (ADR-078). */
  @Get(":handle/home-photos/:photoId")
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Content-Security-Policy", "default-src 'none'")
  @Header("Cache-Control", "public, max-age=600")
  async homePhoto(@Param("handle") handle: string, @Param("photoId") photoId: string) {
    const photo = await this.storefronts.homePhoto(handle, photoId);
    return new StreamableFile(photo.data, { type: photo.contentType, disposition: "inline", length: photo.data.length });
  }

  /**
   * ADR-080: an enquiry from a customer. Guarded in the service: a field people never see, a minimum time to fill
   * in, and limits per phone number and per business. Not limited per address: every visitor reaches the API
   * through the web server, so an address limit would count all visitors together.
   */
  @Post(":handle/enquiries")
  @HttpCode(201)
  async enquire(@Param("handle") handle: string, @Body() body: unknown) {
    return success(await this.enquiries.create(handle, body), "public");
  }

  /**
   * ADR-092: an order from the storefront's order list, saved before it is sent on WhatsApp. Guarded in the service
   * as enquiries are: a field people never see, a minimum time, and limits per phone number and per business.
   */
  @Post(":handle/orders")
  @HttpCode(201)
  async order(@Param("handle") handle: string, @Body() body: unknown) {
    return success(await this.orders.create(handle, body), "public");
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

/** ADR-080: enquiries, for the owner, managers and the people the owner chose (checked in the service). */
@Controller("api/v1/enquiries")
@UseGuards(TenantGuard)
export class EnquiryController {
  constructor(@Inject(OnlineEnquiryService) private readonly enquiries: OnlineEnquiryService) {}

  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query("status") status?: string) {
    const which = status === "handled" || status === "all" ? status : "new";
    return success(await this.enquiries.list(tenant, which), tenant.correlationId);
  }

  @Patch(":id")
  async update(@CurrentTenant() tenant: TenantContext, @Param("id") id: string, @Body() body: unknown) {
    return success({ enquiry: await this.enquiries.update(tenant, id, body) }, tenant.correlationId);
  }
}

/** ADR-092: online orders, for the owner, managers and the people the owner chose (checked in the service). */
@Controller("api/v1/online-orders")
@UseGuards(TenantGuard)
export class OnlineOrderController {
  constructor(@Inject(OnlineOrderService) private readonly orders: OnlineOrderService) {}

  @Get()
  async list(@CurrentTenant() tenant: TenantContext, @Query("status") status?: string) {
    const which = status === "sold" || status === "closed" || status === "all" ? status : "open";
    return success(await this.orders.list(tenant, which), tenant.correlationId);
  }

  @Patch(":id")
  async update(@CurrentTenant() tenant: TenantContext, @Param("id") id: string, @Body() body: unknown) {
    return success({ order: await this.orders.update(tenant, id, body) }, tenant.correlationId);
  }
}
