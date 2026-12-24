import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UseGuards } from "@nestjs/common";
import { ConfirmItsYou, priceChanges } from "../screen-lock/confirm-its-you.js";
import type { Response } from "express";
import { Permission, success } from "@bizora/contracts";
import { ApiError } from "../../common/errors.js";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { Idempotent } from "../idempotency/idempotency.interceptor.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequireAnyPermission, RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { BatchService } from "./batch.service.js";
import { ProductPhotoService } from "./product-photo.service.js";
import { ProductService } from "./product.service.js";
import { SerialService } from "./serial.service.js";
import { ReorderService } from "./reorder.service.js";
import { StockRequestService } from "./stock-request.service.js";
import { StockService } from "./stock.service.js";
import { StockCorrectionsService } from "./stock-corrections.service.js";

@Controller("api/v1")
@UseGuards(TenantGuard, PermissionGuard)
export class InventoryController {
  constructor(
    @Inject(ProductService) private readonly products: ProductService,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(ProductPhotoService) private readonly photos: ProductPhotoService,
    @Inject(StockRequestService) private readonly requests: StockRequestService,
    @Inject(BatchService) private readonly batches: BatchService,
    @Inject(SerialService) private readonly serials: SerialService,
    @Inject(ReorderService) private readonly reorder: ReorderService,
    @Inject(StockCorrectionsService) private readonly corrections: StockCorrectionsService,
  ) {}

  /** A product's batches in a shop, earliest expiry first (ADR-061). */
  @Get("products/:id/batches")
  @RequirePermissions(Permission.STOCK_READ)
  async productBatches(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Query("branchId") branchId?: string) {
    return success(await this.batches.forProduct(tenant, id, branchId), tenant.correlationId);
  }

  /** Stock past its expiry date, or close to it (ADR-061). */
  @Get("stock/expiring")
  @RequirePermissions(Permission.STOCK_READ)
  async expiring(@CurrentTenant() tenant: TenantContext, @Query("branchId") branchId?: string, @Query("days") days?: string) {
    return success(await this.batches.expiring(tenant, branchId, days), tenant.correlationId);
  }

  /** A product's units in a shop that can be sold, by serial number (ADR-062). */
  @Get("products/:id/serials")
  @RequirePermissions(Permission.STOCK_READ)
  async productSerials(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Query("branchId") branchId?: string) {
    return success(await this.serials.forProduct(tenant, id, branchId), tenant.correlationId);
  }

  /** Finds a unit by its serial number or IMEI, with what happened to it (ADR-062). */
  @Get("stock/serials")
  @RequirePermissions(Permission.STOCK_READ)
  async findSerial(@CurrentTenant() tenant: TenantContext, @Query("q") q?: string) {
    return success(await this.serials.lookup(tenant, q), tenant.correlationId);
  }

  /** A product's reorder rules, for every shop and each shop's own (ADR-063). */
  @Get("products/:id/reorder")
  @RequirePermissions(Permission.STOCK_READ)
  async reorderRules(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return success(await this.reorder.rules(tenant, id), tenant.correlationId);
  }

  @Put("products/:id/reorder")
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async saveReorderRule(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success(await this.reorder.save(tenant, id, body), tenant.correlationId);
  }

  @Delete("products/:id/reorder")
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async removeReorderRule(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Query("branchId") branchId?: string) {
    if (branchId !== undefined && !/^[0-9a-f-]{36}$/i.test(branchId)) throw new ApiError("VALIDATION_FAILED", "Choose a shop.", 400, [{ field: "branchId", message: "Not a shop." }]);
    return success(await this.reorder.remove(tenant, id, branchId), tenant.correlationId);
  }

  /** What to buy for a shop: products at or below their reorder point, with how much and from whom (ADR-063). */
  @Get("stock/to-buy")
  @RequirePermissions(Permission.STOCK_READ)
  async toBuy(@CurrentTenant() tenant: TenantContext, @Query("branchId") branchId?: string) {
    return success(await this.reorder.toBuy(tenant, branchId), tenant.correlationId);
  }

  /** Stock changes waiting for a manager or owner (ADR-034). */
  @Get("stock/requests")
  @RequireAnyPermission(Permission.STOCK_ADJUST, Permission.STOCK_RECEIVE, Permission.STOCK_COUNT, Permission.STOCK_TRANSFER)
  async listRequests(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.list(tenant), tenant.correlationId);
  }

  @Post("stock/requests/:id/approve")

  @ConfirmItsYou("approve", { alert: false })
  @HttpCode(200)
  @RequirePermissions(Permission.STOCK_ADJUST)
  @Idempotent()
  async approveRequest(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success({ request: await this.requests.approve(tenant, id, body) }, tenant.correlationId);
  }

  @Post("stock/requests/:id/reject")
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions(Permission.STOCK_ADJUST)
  async rejectRequest(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success({ request: await this.requests.reject(tenant, id, body) }, tenant.correlationId);
  }

  /** Product photos (ADR-033): up to 5 a product. */
  @Get("products/:id/photos")
  @RequirePermissions(Permission.STOCK_READ)
  async listPhotos(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return success(await this.photos.list(tenant, id), tenant.correlationId);
  }

  @Post("products/:id/photos")
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async addPhoto(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success(await this.photos.add(tenant, id, body), tenant.correlationId);
  }

  @Post("products/:id/photos/:photoId/main")
  @HttpCode(200)
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async mainPhoto(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Param("photoId", ParseUUIDPipe) photoId: string) {
    return success(await this.photos.makeMain(tenant, id, photoId), tenant.correlationId);
  }

  @Delete("products/:id/photos/:photoId")
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async removePhoto(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Param("photoId", ParseUUIDPipe) photoId: string) {
    return success(await this.photos.remove(tenant, id, photoId), tenant.correlationId);
  }

  /** The photo itself, for signed-in staff only; the ?v= in its address changes when the photo does. */
  @Get("products/:id/photos/:photoId")
  @RequirePermissions(Permission.STOCK_READ)
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Cache-Control", "private, max-age=86400")
  async photo(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("photoId", ParseUUIDPipe) photoId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.photos.file(tenant, id, photoId);
    response.setHeader("ETag", file.etag);
    return new StreamableFile(file.data, { type: file.contentType, disposition: "inline", length: file.data.length });
  }

  @Get("products")
  @RequirePermissions(Permission.STOCK_READ)
  async list(
    @CurrentTenant() tenant: TenantContext,
    @Query("q") q?: string,
    @Query("page") page?: string,
    @Query("category") category?: string,
    @Query("branchId") branchId?: string,
  ) {
    const result = await this.products.list(tenant, {
      ...(q ? { q } : {}),
      page: Number.parseInt(page ?? "1", 10) || 1,
      ...(category ? { category } : {}),
      ...(branchId ? { branchId } : {}),
    });
    return success(result, tenant.correlationId);
  }

  /** Offline download for looking up products and stock with no network. */
  @Get("products/sync")
  @RequirePermissions(Permission.STOCK_READ)
  async pull(@CurrentTenant() tenant: TenantContext, @Query("products") productCursor?: string, @Query("balances") balanceCursor?: string) {
    return success(
      await this.products.pull(tenant, { ...(productCursor ? { products: productCursor } : {}), ...(balanceCursor ? { balances: balanceCursor } : {}) }),
      tenant.correlationId,
    );
  }

  /** Every product as a CSV file with the columns the product import reads (ADR-065). */
  @Get("products/export.csv")
  @RequirePermissions(Permission.STOCK_READ)
  @Header("Content-Type", "text/csv; charset=utf-8")
  async exportProducts(@CurrentTenant() tenant: TenantContext, @Res({ passthrough: true }) response: Response) {
    const file = await this.products.exportCsv(tenant);
    response.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
    return file.csv;
  }

  @Get("products/:id")
  @RequirePermissions(Permission.STOCK_READ)
  async get(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return success({ product: await this.products.get(tenant, id) }, tenant.correlationId);
  }

  @Get("products/:id/movements")
  @RequirePermissions(Permission.STOCK_READ)
  async movements(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Query("branchId") branchId?: string) {
    return success({ items: await this.stock.movements(tenant, id, branchId) }, tenant.correlationId);
  }

  /** Changes to a product and decisions on its counts, with the reasons given (7f). */
  @Get("products/:id/changes")
  @RequirePermissions(Permission.STOCK_READ)
  async changes(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string) {
    return success({ items: await this.products.changes(tenant, id) }, tenant.correlationId);
  }

  @Post("products")
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  @Idempotent()
  async create(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success({ product: await this.products.create(tenant, body) }, tenant.correlationId);
  }

  @Patch("products/:id")

  @ConfirmItsYou("change_price", { when: priceChanges, href: (req) => `/app/stock/${String(req.params.id)}` })
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async update(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success({ product: await this.products.update(tenant, id, body) }, tenant.correlationId);
  }

  @Post("products/:id/archive")
  @HttpCode(200)
  @RequirePermissions(Permission.PRODUCTS_MANAGE)
  async archive(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success(await this.products.archive(tenant, id, body), tenant.correlationId);
  }

  @Post("stock/receive")
  @RequirePermissions(Permission.STOCK_RECEIVE)
  @Idempotent()
  async receive(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.stock.receive(tenant, body), tenant.correlationId);
  }

  /** Goods sent back to a supplier (ADR-030). Money back from them needs purchases.manage (checked in the service). */
  @Post("stock/return-to-supplier")
  @RequirePermissions(Permission.STOCK_RECEIVE)
  @Idempotent()
  async returnToSupplier(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.stock.returnToSupplier(tenant, body), tenant.correlationId);
  }

  @Post("stock/adjust")
  // A store keeper (stock.count) asks; it waits for a manager or owner (ADR-034).
  @RequireAnyPermission(Permission.STOCK_ADJUST, Permission.STOCK_COUNT)
  @Idempotent()
  async adjust(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.stock.adjust(tenant, body), tenant.correlationId);
  }

  /** Start one product's stock afresh in this shop: owners and managers only (ADR-110). */
  @Post("stock/reset")
  @ConfirmItsYou("reset_stock", { href: () => "/app/stock" })
  @RequirePermissions(Permission.STOCK_CORRECT)
  @Idempotent()
  async reset(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.corrections.reset(tenant, body), tenant.correlationId);
  }

  /** Start all stock in this shop afresh (ADR-110). */
  @Post("stock/reset-shop")
  @ConfirmItsYou("reset_stock", { href: () => "/app/stock" })
  @RequirePermissions(Permission.STOCK_CORRECT)
  @Idempotent()
  async resetShop(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.corrections.resetShop(tenant, body), tenant.correlationId);
  }

  /** Correct what the stock on hand in this shop cost (ADR-110). */
  @Post("stock/revalue")
  @ConfirmItsYou("revalue_stock", { href: () => "/app/stock" })
  @RequirePermissions(Permission.STOCK_CORRECT, Permission.PRICES_COST_READ)
  @Idempotent()
  async revalue(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.corrections.revalue(tenant, body), tenant.correlationId);
  }

  @Post("stock/transfer")
  @RequirePermissions(Permission.STOCK_TRANSFER)
  @Idempotent()
  async transfer(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.stock.transfer(tenant, body), tenant.correlationId);
  }

  @Post("stock/counts")
  @RequirePermissions(Permission.STOCK_COUNT)
  @Idempotent()
  async count(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success({ count: await this.stock.count(tenant, body) }, tenant.correlationId);
  }

  @Get("stock/counts")
  @RequirePermissions(Permission.STOCK_ADJUST)
  async pending(@CurrentTenant() tenant: TenantContext) {
    return success({ items: await this.stock.pendingCounts(tenant) }, tenant.correlationId);
  }

  @Post("stock/counts/:id/approve")

  @ConfirmItsYou("approve", { alert: false })
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions(Permission.STOCK_ADJUST)
  async approve(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success({ count: await this.stock.approveCount(tenant, id, body) }, tenant.correlationId);
  }

  @Post("stock/counts/:id/reject")
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions(Permission.STOCK_ADJUST)
  async reject(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success({ count: await this.stock.rejectCount(tenant, id, body) }, tenant.correlationId);
  }

  @Get("stock/shops")
  @RequireAnyPermission(Permission.STOCK_TRANSFER, Permission.STOCK_RECEIVE, Permission.PURCHASES_MANAGE)
  async shops(@CurrentTenant() tenant: TenantContext) {
    return success({ items: await this.stock.shops(tenant) }, tenant.correlationId);
  }

  @Get("stock/low")
  @RequirePermissions(Permission.STOCK_READ)
  async low(@CurrentTenant() tenant: TenantContext, @Query("branchId") branchId?: string) {
    return success({ items: await this.stock.lowStock(tenant, branchId) }, tenant.correlationId);
  }

  @Get("stock/below-zero")
  @RequirePermissions(Permission.STOCK_ADJUST)
  async belowZero(@CurrentTenant() tenant: TenantContext) {
    return success({ items: await this.stock.belowZero(tenant) }, tenant.correlationId);
  }
}
