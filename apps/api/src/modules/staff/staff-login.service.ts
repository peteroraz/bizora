import { randomInt } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { hashPassword } from "@bizora/auth";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import {
  createStaffLoginSchema,
  isHigherPrivilege,
  Permission,
  STAFF_PHOTO_MAX_BYTES,
  TEMPORARY_PASSWORD_DAYS,
  type Role,
  type StaffLoginCredentials,
} from "@bizora/contracts";
import { and, asc, eq, inArray, like, ne } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import { resolveStaffShop } from "../../common/staff-shop.js";
import { canManageBranchSettings } from "../../common/tenant-scope.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { memberships, organizations, staffLoginRequests, userPhotos, users } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { SessionService } from "../identity/session.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { TenantRepository } from "../tenant/tenant.repository.js";

type Meta = { ip?: string | null; userAgent?: string | null };

/** Letters and numbers that can't be mistaken for each other when read off a phone: no 0/o, 1/l/i. */
const READABLE = "abcdefghjkmnpqrstuvwxyz23456789";

/** A temporary password like "k7dq-m4xa": easy to type from a WhatsApp message, never kept in plain form. */
export function temporaryPassword() {
  const pick = () => READABLE[randomInt(READABLE.length)];
  const part = () => Array.from({ length: 4 }, pick).join("");
  return `${part()}-${part()}`;
}

/** The name part of a username: the first name in plain letters, "ada" from "Adá". */
export function usernameBase(text: string) {
  const plain = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  return plain.slice(0, 20) || "staff";
}

/**
 * Staff who sign in with a username (ADR-122). The owner and administrators (`users.manage`) make logins and reset
 * passwords at once; a manager (`staff.manage` only) asks, and the owner or an administrator approves or refuses.
 */
@Injectable()
export class StaffLoginService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TenantRepository) private readonly tenants: TenantRepository,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  /** The owner and administrators decide; a manager's request waits for them. */
  private approves(tenant: TenantContext) {
    return tenant.permissions.includes(Permission.USERS_MANAGE);
  }

  private assertPerson(tenant: TenantContext) {
    if (tenant.deviceId) throw new ApiError("FORBIDDEN", "Sign in as the owner or a manager to manage staff.", 403);
  }

  async create(tenant: TenantContext, raw: unknown, meta: Meta): Promise<StaffLoginCredentials> {
    this.assertPerson(tenant);
    const payload = createStaffLoginSchema.parse(raw);
    if (isHigherPrivilege(payload.role, tenant.role)) {
      throw new ApiError("ROLE_ESCALATION_FORBIDDEN", "You cannot give a job above your own.", 403, [{ field: "role", message: "Choose a lower job." }]);
    }
    const businessId = tenant.membershipBusinessId ?? tenant.businessId;
    if (!businessId) throw new ApiError("VALIDATION_ERROR", "Choose a business first.", 400);
    // One shop, all shops, or the first shop when nobody chose (ADR-077).
    const branchId = await resolveStaffShop(this.db, tenant, businessId, payload.branchId);
    if (branchId) {
      const branch = await this.tenants.findBranch(tenant.tenantId, branchId);
      if (!branch || !canManageBranchSettings(tenant, branch)) throw new ApiError("FORBIDDEN", "That shop is outside your access.", 403);
    }
    const photo = payload.photo ? Buffer.from(payload.photo.data, "base64") : null;
    if (photo && (photo.length === 0 || photo.length > STAFF_PHOTO_MAX_BYTES)) {
      throw new ApiError("VALIDATION_ERROR", "The photo is too big. Choose another one.", 400, [{ field: "photo", message: "Too big." }]);
    }
    await this.entitlements.assertWithinLimit(tenant.tenantId, "max_staff");

    const approved = this.approves(tenant);
    const [organization] = await this.db.select({ handle: organizations.handle }).from(organizations).where(eq(organizations.id, tenant.tenantId)).limit(1);
    if (!organization) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    const expiresAt = approved ? this.expiry() : null;
    const userId = newId();
    const membershipId = newId();
    // An administrator for all shops covers the whole organization, as when invited (ADR-077).
    const wholeOrganization = payload.role === "ADMINISTRATOR" && branchId === null && !tenant.membershipBusinessId;

    const username = await this.db.transaction(async (tx) => {
      const name = await this.freeUsername(tx, payload.firstName, payload.surname, organization.handle);
      await tx.insert(users).values({
        id: userId,
        kind: "username",
        username: name,
        email: null,
        passwordHash,
        displayName: `${payload.firstName} ${payload.surname}`,
        firstName: payload.firstName,
        surname: payload.surname,
        phoneE164: payload.phoneE164,
        mustChangePassword: true,
        temporaryPasswordExpiresAt: expiresAt,
        createdBy: tenant.userId,
        updatedBy: tenant.userId,
      });
      await tx.insert(memberships).values({
        id: membershipId,
        tenantId: tenant.tenantId,
        userId,
        role: payload.role,
        businessId: wholeOrganization ? null : businessId,
        branchId,
        // A manager's new login works only once approved.
        status: approved ? "ACTIVE" : "PENDING",
        phoneE164: payload.phoneE164,
        createdBy: tenant.userId,
        updatedBy: tenant.userId,
      });
      if (photo && payload.photo) await tx.insert(userPhotos).values({ userId, mimeType: payload.photo.mimeType, bytes: photo });
      if (!approved) await tx.insert(staffLoginRequests).values({ id: newId(), tenantId: tenant.tenantId, membershipId, kind: "create", requestedBy: tenant.userId });
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: "staff_login.created",
          entityType: "membership",
          entityId: membershipId,
          correlationId: tenant.correlationId,
          businessId,
          branchId,
          metadata: { role: payload.role, username: name, waitingForApproval: !approved, photo: photo !== null },
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
        },
        tx,
      );
      if (!approved) await this.tellDeciders(tx, tenant);
      return name;
    });
    return this.credentials(membershipId, username, password, expiresAt, payload.phoneE164, payload.firstName, !approved);
  }

  /** A new temporary password, at once from the owner or an administrator, after approval from a manager. */
  async reset(tenant: TenantContext, membershipId: string, meta: Meta): Promise<StaffLoginCredentials> {
    this.assertPerson(tenant);
    const target = await this.findLogin(tenant, membershipId);
    if (target.membership.status === "PENDING") throw new ApiError("CONFLICT", "This login is still waiting for approval.", 409);
    if (target.membership.userId === tenant.userId) throw new ApiError("FORBIDDEN", "Change your own password in Settings › Security.", 403);
    if (isHigherPrivilege(target.membership.role as Role, tenant.role) || (target.membership.role === tenant.role && !this.approves(tenant))) {
      throw new ApiError("FORBIDDEN", "You cannot reset the password of someone with this job.", 403);
    }
    const approved = this.approves(tenant);
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    const expiresAt = approved ? this.expiry() : null;
    await this.db.transaction(async (tx) => {
      if (approved) {
        await tx.update(users).set({ passwordHash, mustChangePassword: true, temporaryPasswordExpiresAt: expiresAt, updatedAt: new Date(), updatedBy: tenant.userId }).where(eq(users.id, target.user.id));
      } else {
        const [waiting] = await tx.select({ id: staffLoginRequests.id }).from(staffLoginRequests).where(and(eq(staffLoginRequests.membershipId, membershipId), eq(staffLoginRequests.status, "PENDING"))).limit(1);
        if (waiting) throw new ApiError("CONFLICT", "A request for this person is already waiting for approval.", 409);
        await tx.insert(staffLoginRequests).values({ id: newId(), tenantId: tenant.tenantId, membershipId, kind: "reset", passwordHash, requestedBy: tenant.userId });
        await this.tellDeciders(tx, tenant);
      }
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: "staff_login.password_reset",
          entityType: "membership",
          entityId: membershipId,
          correlationId: tenant.correlationId,
          businessId: target.membership.businessId,
          branchId: target.membership.branchId,
          metadata: { username: target.user.username, waitingForApproval: !approved },
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
        },
        tx,
      );
    });
    // The old password stops working at once: anyone signed in with it is signed out.
    if (approved) await this.sessions.revokeAllForUser(target.user.id);
    return this.credentials(membershipId, target.user.username!, password, expiresAt, target.user.phoneE164 ?? target.membership.phoneE164, target.user.firstName ?? target.user.displayName, !approved);
  }

  /** Requests waiting for the owner or an administrator. */
  async waiting(tenant: TenantContext) {
    const rows = await this.db
      .select({ request: staffLoginRequests, name: users.displayName, username: users.username, role: memberships.role, branchId: memberships.branchId })
      .from(staffLoginRequests)
      .innerJoin(memberships, and(eq(memberships.tenantId, staffLoginRequests.tenantId), eq(memberships.id, staffLoginRequests.membershipId)))
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(staffLoginRequests.tenantId, tenant.tenantId), eq(staffLoginRequests.status, "PENDING")))
      .orderBy(asc(staffLoginRequests.createdAt));
    const askers = rows.length ? await this.db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, [...new Set(rows.map((row) => row.request.requestedBy))])) : [];
    return rows.map((row) => ({
      id: row.request.id,
      kind: row.request.kind,
      membershipId: row.request.membershipId,
      name: row.name,
      username: row.username,
      role: row.role,
      branchId: row.branchId,
      requestedBy: askers.find((asker) => asker.id === row.request.requestedBy)?.name ?? null,
      createdAt: row.request.createdAt.toISOString(),
    }));
  }

  async decide(tenant: TenantContext, requestId: string, decision: "approve" | "refuse", meta: Meta) {
    this.assertPerson(tenant);
    if (!this.approves(tenant)) throw new ApiError("FORBIDDEN", "Only the owner or an administrator can approve this.", 403);
    const outcome = await this.db.transaction(async (tx) => {
      // Locked, so two people answering at once can't both act on it.
      const [request] = await tx
        .select()
        .from(staffLoginRequests)
        .where(and(eq(staffLoginRequests.tenantId, tenant.tenantId), eq(staffLoginRequests.id, requestId)))
        .for("update")
        .limit(1);
      if (!request) throw new ApiError("NOT_FOUND", "That request was not found.", 404);
      if (request.status !== "PENDING") throw new ApiError("CONFLICT", "That request was already answered.", 409);
      const [membership] = await tx.select().from(memberships).where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, request.membershipId))).limit(1);
      if (!membership) throw new ApiError("NOT_FOUND", "That person was not found.", 404);
      const now = new Date();
      if (decision === "approve") {
        if (request.kind === "create") {
          await tx.update(memberships).set({ status: "ACTIVE", updatedAt: now, updatedBy: tenant.userId }).where(and(eq(memberships.id, membership.id), eq(memberships.status, "PENDING")));
          await tx.update(users).set({ temporaryPasswordExpiresAt: this.expiry(), updatedAt: now, updatedBy: tenant.userId }).where(eq(users.id, membership.userId));
        } else {
          await tx.update(users).set({ passwordHash: request.passwordHash, mustChangePassword: true, temporaryPasswordExpiresAt: this.expiry(), updatedAt: now, updatedBy: tenant.userId }).where(eq(users.id, membership.userId));
        }
      } else if (request.kind === "create") {
        // A refused new login never worked: it leaves, and its place on the plan is free again.
        await tx.update(memberships).set({ status: "REMOVED", updatedAt: now, updatedBy: tenant.userId }).where(eq(memberships.id, membership.id));
      }
      await tx
        .update(staffLoginRequests)
        .set({ status: decision === "approve" ? "APPROVED" : "REFUSED", decidedBy: tenant.userId, decidedAt: now, passwordHash: null })
        .where(eq(staffLoginRequests.id, request.id));
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: decision === "approve" ? "staff_login.approved" : "staff_login.refused",
          entityType: "membership",
          entityId: membership.id,
          correlationId: tenant.correlationId,
          businessId: membership.businessId,
          branchId: membership.branchId,
          metadata: { kind: request.kind, requestedBy: request.requestedBy },
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
        },
        tx,
      );
      // The manager who asked hears the answer.
      const [asker] = await tx.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.userId, request.requestedBy), eq(memberships.status, "ACTIVE"))).limit(1);
      const [actor] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, tenant.userId)).limit(1);
      if (asker) await this.notifications.notify(tx, tenant.tenantId, [asker.id], { kind: decision === "approve" ? "staff.login_approved" : "staff.login_refused", saleId: null, actorName: actor?.name ?? null });
      return { kind: request.kind, userId: membership.userId };
    });
    // An approved reset replaces the password: anyone signed in with the old one is signed out.
    if (decision === "approve" && outcome.kind === "reset") await this.sessions.revokeAllForUser(outcome.userId);
    return { id: requestId, status: decision === "approve" ? "APPROVED" : "REFUSED" };
  }

  /** The photo of someone in this business. */
  async photo(tenant: TenantContext, membershipId: string) {
    const [row] = await this.db
      .select({ mimeType: userPhotos.mimeType, bytes: userPhotos.bytes })
      .from(memberships)
      .innerJoin(userPhotos, eq(userPhotos.userId, memberships.userId))
      .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, membershipId)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "No photo.", 404);
    return row;
  }

  private expiry() {
    return new Date(Date.now() + TEMPORARY_PASSWORD_DAYS * 24 * 60 * 60 * 1000);
  }

  /** ada@vigofoods, then ada.okafor@vigofoods, then ada2@vigofoods… */
  private async freeUsername(tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0], firstName: string, surname: string, handle: string) {
    const first = usernameBase(firstName);
    const taken = new Set(
      (await tx.select({ username: users.username }).from(users).where(like(users.username, `${first}%@${handle}`))).map((row) => row.username),
    );
    const candidates = [first, `${first}.${usernameBase(surname)}`.slice(0, 30), ...Array.from({ length: 98 }, (_, index) => `${first}${index + 2}`)];
    const free = candidates.map((name) => `${name}@${handle}`).find((name) => !taken.has(name));
    if (!free) throw new ApiError("CONFLICT", "Too many staff have this first name. Add a letter to it.", 409);
    return free;
  }

  private async findLogin(tenant: TenantContext, membershipId: string) {
    const [row] = await this.db
      .select({ membership: memberships, user: users })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.id, membershipId), ne(memberships.status, "REMOVED"), eq(users.kind, "username")))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "That staff login was not found.", 404);
    // Someone tied to one shop manages only that shop's staff.
    if (tenant.membershipBranchId && row.membership.branchId !== tenant.membershipBranchId) throw new ApiError("NOT_FOUND", "That staff login was not found.", 404);
    return row;
  }

  /** The owner and administrators get a notification to approve or refuse. */
  private async tellDeciders(tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0], tenant: TenantContext) {
    const deciders = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenant.tenantId), inArray(memberships.role, ["OWNER", "ADMINISTRATOR"]), eq(memberships.status, "ACTIVE")));
    const [actor] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, tenant.userId)).limit(1);
    if (deciders.length) await this.notifications.notify(tx, tenant.tenantId, deciders.map((row) => row.id), { kind: "staff.login_waiting", saleId: null, actorName: actor?.name ?? null });
  }

  private credentials(membershipId: string, username: string, password: string, expiresAt: Date | null, phone: string | null, firstName: string, waiting: boolean): StaffLoginCredentials {
    const link = `${publicWebOrigin(this.env)}/login?u=${encodeURIComponent(username)}`;
    const message = [
      `Hello ${firstName}, here is your Bukzora sign-in.`,
      `Open: ${link}`,
      `Username: ${username}`,
      `Temporary password: ${password}`,
      `You will choose your own password when you sign in. The temporary one works for ${TEMPORARY_PASSWORD_DAYS} days.`,
    ].join("\n");
    return {
      membershipId,
      username,
      temporaryPassword: password,
      expiresAt: expiresAt?.toISOString() ?? null,
      link,
      whatsAppHref: `https://wa.me/${(phone ?? "").replace(/\D/g, "")}?text=${encodeURIComponent(message)}`,
      waitingForApproval: waiting,
    };
  }
}
