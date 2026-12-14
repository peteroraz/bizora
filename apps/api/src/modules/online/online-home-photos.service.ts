import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ONLINE_HOME_PHOTO_MAX, PRODUCT_PHOTO_MAX_BYTES, PRODUCT_PHOTO_MAX_SIDE, productPhotoUploadSchema } from "@bizora/contracts";
import { and, asc, eq } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { businesses, onlineHomePhotos } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { imageSize } from "../branding/logo-image.js";
import { requireBusiness } from "../inventory/inventory-scope.js";

/** Welcome-page photos are shown wide, so a small one would look blurred. */
const MIN_SIDE = 320;

const PROBLEM = {
  not_image: "That is not a JPEG or PNG photo.",
  too_big: "That photo is too large. Try again; the app shrinks photos before sending.",
  too_small: "That photo is too small for the welcome page. Use one at least 320 pixels on each side.",
} as const;

/** Each welcome photo's id and short version, in the owner's order, for addresses that change with the photo. */
export async function homePhotoList(executor: DbExecutor, tenantId: string, businessId: string) {
  const rows = await executor
    .select({ id: onlineHomePhotos.id, sha256: onlineHomePhotos.sha256, position: onlineHomePhotos.position })
    .from(onlineHomePhotos)
    .where(and(eq(onlineHomePhotos.tenantId, tenantId), eq(onlineHomePhotos.businessId, businessId)))
    .orderBy(asc(onlineHomePhotos.position), asc(onlineHomePhotos.createdAt));
  return rows.map((row) => ({ id: row.id, v: row.sha256.slice(0, 12) }));
}

/**
 * The storefront's welcome-page photos (ADR-079): up to 6 (fewer on some plans, ADR-103), chosen by the owner, shown as a slideshow. Same checks
 * as product photos; every change is in the activity log.
 */
@Injectable()
export class OnlineHomePhotoService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  async add(tenant: TenantContext, raw: unknown) {
    const payload = productPhotoUploadSchema.parse(raw);
    const data = Buffer.from(payload.dataBase64, "base64");
    if (data.length > PRODUCT_PHOTO_MAX_BYTES) throw this.problem("too_big");
    const size = imageSize(data);
    if (!size || size.type !== payload.contentType) throw this.problem("not_image");
    if (size.width < MIN_SIDE || size.height < MIN_SIDE) throw this.problem("too_small");
    if (size.width > PRODUCT_PHOTO_MAX_SIDE || size.height > PRODUCT_PHOTO_MAX_SIDE) throw this.problem("too_big");
    const limits = await this.entitlements.showLimits(tenant.tenantId);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      // One photo added at a time per business, so two phones cannot both add the seventh.
      await tx.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.tenantId, tenant.tenantId), eq(businesses.id, business.id))).for("update");
      const existing = await homePhotoList(tx, tenant.tenantId, business.id);
      if (existing.length >= limits.homePhotos && limits.homePhotos < ONLINE_HOME_PHOTO_MAX) {
        // ADR-103: the plan allows fewer welcome photos than Bukzora can keep.
        throw new ApiError("PLAN_LIMIT", `Your ${limits.plan} plan allows ${limits.homePhotos} welcome-page photos. Remove one, or upgrade to add up to ${ONLINE_HOME_PHOTO_MAX}.`, 402, [
          { field: "max_home_photos", message: `${existing.length}/${limits.homePhotos}` },
        ]);
      }
      if (existing.length >= ONLINE_HOME_PHOTO_MAX) {
        throw new ApiError("TOO_MANY_PHOTOS", `The welcome page can have up to ${ONLINE_HOME_PHOTO_MAX} photos. Remove one first.`, 409);
      }
      const id = newId();
      const sha256 = createHash("sha256").update(data).digest("hex");
      await tx.insert(onlineHomePhotos).values({
        id,
        tenantId: tenant.tenantId,
        businessId: business.id,
        position: existing.length,
        contentType: payload.contentType,
        data,
        byteSize: data.length,
        width: size.width,
        height: size.height,
        sha256,
        createdBy: tenant.userId,
      });
      await this.record(tx, tenant, business.id, "online.home_photo_added", id);
      return homePhotoList(tx, tenant.tenantId, business.id);
    });
  }

  async remove(tenant: TenantContext, photoId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const removed = await tx
        .delete(onlineHomePhotos)
        .where(and(eq(onlineHomePhotos.tenantId, tenant.tenantId), eq(onlineHomePhotos.businessId, business.id), eq(onlineHomePhotos.id, photoId)))
        .returning({ id: onlineHomePhotos.id });
      if (removed.length === 0) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
      await this.renumber(tx, tenant.tenantId, business.id);
      await this.record(tx, tenant, business.id, "online.home_photo_removed", photoId);
      return homePhotoList(tx, tenant.tenantId, business.id);
    });
  }

  /** A welcome photo for the owner's own screen, before or after the storefront is online. */
  async read(tenant: TenantContext, photoId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
    const business = await requireBusiness(this.db, tenant);
    const [row] = await this.db
      .select({ data: onlineHomePhotos.data, contentType: onlineHomePhotos.contentType })
      .from(onlineHomePhotos)
      .where(and(eq(onlineHomePhotos.tenantId, tenant.tenantId), eq(onlineHomePhotos.businessId, business.id), eq(onlineHomePhotos.id, photoId)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
    return row;
  }

  /** Make a photo the first one people see. */
  async makeFirst(tenant: TenantContext, photoId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
    return this.db.transaction(async (tx) => {
      const business = await requireBusiness(tx, tenant);
      const list = await homePhotoList(tx, tenant.tenantId, business.id);
      if (!list.some((photo) => photo.id === photoId)) throw new ApiError("NOT_FOUND", "That photo was not found.", 404);
      const order = [photoId, ...list.map((photo) => photo.id).filter((id) => id !== photoId)];
      for (const [position, id] of order.entries()) {
        await tx.update(onlineHomePhotos).set({ position }).where(and(eq(onlineHomePhotos.tenantId, tenant.tenantId), eq(onlineHomePhotos.id, id)));
      }
      await this.record(tx, tenant, business.id, "online.home_photo_first", photoId);
      return homePhotoList(tx, tenant.tenantId, business.id);
    });
  }

  private async renumber(tx: DbExecutor, tenantId: string, businessId: string) {
    for (const [position, photo] of (await homePhotoList(tx, tenantId, businessId)).entries()) {
      await tx.update(onlineHomePhotos).set({ position }).where(and(eq(onlineHomePhotos.tenantId, tenantId), eq(onlineHomePhotos.id, photo.id)));
    }
  }

  private problem(kind: keyof typeof PROBLEM) {
    return new ApiError("BAD_PHOTO", PROBLEM[kind], 400, [{ field: "photo", message: PROBLEM[kind] }]);
  }

  private async record(tx: DbExecutor, tenant: TenantContext, businessId: string, action: string, photoId: string) {
    await this.audit.record(
      { tenantId: tenant.tenantId, actorUserId: tenant.userId, action, entityType: "online_home_photo", entityId: photoId, correlationId: tenant.correlationId, businessId, metadata: {} },
      tx,
    );
  }
}
