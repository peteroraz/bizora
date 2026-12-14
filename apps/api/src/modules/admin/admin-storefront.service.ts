import { Inject, Injectable } from "@nestjs/common";
import { adminReasonSchema } from "@bizora/contracts";
import { and, count, eq } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { supportAuditFields, type SupportActor } from "../../common/support-actor.js";
import type { AppDatabase } from "../../db/database.js";
import { businesses, memberships, onlineListings, onlineSettings, organizations } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import type { AdminStaffMember } from "./admin-session.service.js";

/**
 * Bukzora support takes a storefront offline when it breaks the rules, or puts it back (ADR-078). Only the
 * storefront changes: the business keeps selling. The owner is told why; both logs keep who and why.
 */
@Injectable()
export class AdminStorefrontService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AdminAuditService) private readonly adminAudit: AdminAuditService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  async state(tenantId: string) {
    const [org] = await this.db.select({ handle: organizations.handle }).from(organizations).where(eq(organizations.id, tenantId)).limit(1);
    if (!org) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    const rows = await this.db
      .select({ settings: onlineSettings, businessName: businesses.name })
      .from(onlineSettings)
      .innerJoin(businesses, and(eq(businesses.tenantId, onlineSettings.tenantId), eq(businesses.id, onlineSettings.businessId)))
      .where(eq(onlineSettings.tenantId, tenantId));
    const [listed] = await this.db.select({ n: count() }).from(onlineListings).where(eq(onlineListings.tenantId, tenantId));
    const published = rows.find((row) => row.settings.published) ?? rows[0];
    return {
      handle: org.handle,
      exists: rows.length > 0,
      published: Boolean(published?.settings.published),
      businessName: published?.businessName ?? null,
      items: Number(listed?.n ?? 0),
      takenDown: published?.settings.takenDownAt ? { at: published.settings.takenDownAt.toISOString(), reason: published.settings.takenDownReason } : null,
    };
  }

  async takeDown(tenantId: string, raw: unknown, admin: AdminStaffMember, actor: Omit<SupportActor, "reason">) {
    const reason = this.reasonOf(raw);
    await this.db.transaction(async (tx) => {
      const rows = await tx.select({ takenDownAt: onlineSettings.takenDownAt }).from(onlineSettings).where(eq(onlineSettings.tenantId, tenantId)).for("update");
      if (rows.length === 0) throw new ApiError("NO_STOREFRONT", "This business has no storefront.", 404);
      if (rows.every((row) => row.takenDownAt)) throw new ApiError("ALREADY_TAKEN_DOWN", "This storefront is already taken down.", 409);
      await tx.update(onlineSettings).set({ takenDownAt: new Date(), takenDownReason: reason, takenDownBy: admin.staffId, updatedAt: new Date() }).where(eq(onlineSettings.tenantId, tenantId));
      await this.audit.record({ ...supportAuditFields({ ...actor, reason }), tenantId, action: "online.taken_down", entityType: "online_settings", entityId: tenantId, metadata: { reason } }, tx);
      await this.notifyOwners(tx, tenantId, "online.taken_down", reason);
    });
    await this.adminAudit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "online.taken_down", targetType: "business", targetId: tenantId, tenantId, reason, metadata: {}, ip: actor.ip ?? null });
    return this.state(tenantId);
  }

  async restore(tenantId: string, raw: unknown, admin: AdminStaffMember, actor: Omit<SupportActor, "reason">) {
    const reason = this.reasonOf(raw);
    await this.db.transaction(async (tx) => {
      const rows = await tx.select({ takenDownAt: onlineSettings.takenDownAt }).from(onlineSettings).where(eq(onlineSettings.tenantId, tenantId)).for("update");
      if (!rows.some((row) => row.takenDownAt)) throw new ApiError("NOT_TAKEN_DOWN", "This storefront is not taken down.", 409);
      await tx.update(onlineSettings).set({ takenDownAt: null, takenDownReason: null, takenDownBy: null, updatedAt: new Date() }).where(eq(onlineSettings.tenantId, tenantId));
      await this.audit.record({ ...supportAuditFields({ ...actor, reason }), tenantId, action: "online.restored", entityType: "online_settings", entityId: tenantId, metadata: { reason } }, tx);
      await this.notifyOwners(tx, tenantId, "online.restored", reason);
    });
    await this.adminAudit.record({ staffId: admin.staffId, staffEmail: admin.email, action: "online.restored", targetType: "business", targetId: tenantId, tenantId, reason, metadata: {}, ip: actor.ip ?? null });
    return this.state(tenantId);
  }

  private reasonOf(raw: unknown) {
    const parsed = adminReasonSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new ApiError("VALIDATION_FAILED", "Say why, in a few words.", 400, [{ field: "reason", message: "Say why, in a few words." }]);
    return parsed.data.reason;
  }

  private async notifyOwners(tx: Parameters<NotificationService["notify"]>[0], tenantId: string, kind: "online.taken_down" | "online.restored", reason: string) {
    const owners = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
    // The owner sees the reason: it tells them what to fix.
    await this.notifications.notify(tx, tenantId, owners.map((row) => row.id), { kind, saleId: null, actorName: "Bukzora", data: { summary: reason } });
  }
}
