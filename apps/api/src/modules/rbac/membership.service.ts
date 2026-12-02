import { Inject, Injectable } from "@nestjs/common";
import { isHigherPrivilege, Permission, STAFF_ROLES, updateMembershipSchema, type Role } from "@bizora/contracts";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { resolveStaffShop } from "../../common/staff-shop.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { branches, memberships, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { SessionService } from "../identity/session.service.js";

/**
 * Move a person or a PIN staff member to another shop, another job, or both (ADR-077). The same rules as inviting:
 * nobody gives a job above their own or changes someone above them, the owner cannot be changed here, and someone
 * tied to one shop only moves staff of that shop within it. The person is signed out of this workspace so the
 * change takes effect at once.
 */
@Injectable()
export class MembershipService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async update(tenant: TenantContext, membershipId: string, raw: unknown) {
    const payload = updateMembershipSchema.parse(raw);
    const [row] = await this.db
      .select({ membership: memberships, kind: users.kind, displayName: users.displayName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, membershipId)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That staff member was not found.", 404);
    const { membership } = row;
    const pinStaff = row.kind === "staff";

    if (membership.id === tenant.membershipId) throw new ApiError("FORBIDDEN", "You cannot change your own shop or job.", 403);
    if (membership.role === "OWNER") throw new ApiError("FORBIDDEN", "The owner's shop and job cannot be changed here.", 403);
    if (!tenant.permissions.includes(pinStaff ? Permission.STAFF_MANAGE : Permission.USERS_MANAGE)) {
      throw new ApiError("FORBIDDEN", pinStaff ? "You cannot change shop staff." : "Only the owner or an administrator can change this person.", 403);
    }
    if (isHigherPrivilege(membership.role as Role, tenant.role)) {
      throw new ApiError("ROLE_ESCALATION_FORBIDDEN", "You cannot change someone whose job is above your own.", 403);
    }
    if (tenant.membershipBranchId && membership.branchId !== tenant.membershipBranchId) {
      throw new ApiError("FORBIDDEN", "You can only change staff of your own shop.", 403);
    }

    const role = payload.role ?? (membership.role as Role);
    if (payload.role) {
      if (role === "OWNER") throw new ApiError("FORBIDDEN", "There is one owner. Choose another job.", 403, [{ field: "role", message: "Choose another job." }]);
      if (isHigherPrivilege(role, tenant.role)) throw new ApiError("ROLE_ESCALATION_FORBIDDEN", "You cannot give a job above your own.", 403, [{ field: "role", message: "Choose a lower job." }]);
      if (pinStaff && !(STAFF_ROLES as readonly string[]).includes(role)) {
        throw new ApiError("VALIDATION_ERROR", "Staff who sign in with a PIN can be a sales person, cashier, store keeper or general staff.", 400, [{ field: "role", message: "Choose a shop job." }]);
      }
    }
    const currentBusiness = membership.businessId ?? tenant.businessId;
    if (!currentBusiness) throw new ApiError("VALIDATION_ERROR", "Choose a business first.", 400);
    const branchId = payload.branchId === undefined ? membership.branchId : await resolveStaffShop(this.db, tenant, currentBusiness, payload.branchId);
    // An administrator for all shops covers the whole organization, as when invited (ADR-077).
    const businessId = role === "ADMINISTRATOR" && branchId === null && !tenant.membershipBusinessId ? null : currentBusiness;
    // ADR-080: storefront enquiries go to people who sign in on their own phone, not to a shared shop phone.
    if (payload.receivesEnquiries && pinStaff) {
      throw new ApiError("VALIDATION_ERROR", "Staff who sign in with a PIN on a shop phone cannot get enquiries. Invite them to sign in on their own phone.", 400, [{ field: "receivesEnquiries", message: "Not for PIN staff." }]);
    }
    const receivesEnquiries = payload.receivesEnquiries ?? membership.receivesEnquiries;
    const placeChanged = role !== membership.role || branchId !== membership.branchId || businessId !== membership.businessId;

    if (!placeChanged && receivesEnquiries === membership.receivesEnquiries) return this.present(membership, row.displayName, row.kind);

    const [updated] = await this.db
      .update(memberships)
      .set({
        role,
        branchId,
        businessId,
        receivesEnquiries,
        // Someone tied to one shop opens in it; the default shop only matters for all shops (ADR-032).
        ...(branchId ? { defaultBranchId: null } : {}),
        updatedAt: new Date(),
        updatedBy: tenant.userId,
      })
      .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, membership.id)))
      .returning();
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "membership.changed",
      entityType: "membership",
      entityId: membership.id,
      correlationId: tenant.correlationId,
      businessId,
      branchId,
      metadata:
        receivesEnquiries === membership.receivesEnquiries
          ? { from: { role: membership.role, branchId: membership.branchId }, to: { role, branchId } }
          : { from: { role: membership.role, branchId: membership.branchId, receivesEnquiries: membership.receivesEnquiries }, to: { role, branchId, receivesEnquiries } },
    });
    // A new job or shop takes effect at once; getting enquiries or not needs no new sign-in.
    if (placeChanged) await this.sessions.revokeInTenant(tenant.tenantId, membership.userId);
    return this.present(updated ?? membership, row.displayName, row.kind);
  }

  private async present(membership: typeof memberships.$inferSelect, displayName: string | null, kind: string) {
    const [shop] = membership.branchId
      ? await this.db
          .select({ name: branches.name })
          .from(branches)
          .where(and(eq(branches.tenantId, membership.tenantId), eq(branches.id, membership.branchId)))
          .limit(1)
      : [];
    return { membershipId: membership.id, displayName, kind, role: membership.role, branchId: membership.branchId, branchName: shop?.name ?? null, receivesEnquiries: membership.receivesEnquiries };
  }
}
