import { EntitlementService } from "../entitlements/entitlement.service.js";
import { randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { hashPassword, sha256Hex, verifyPassword } from "@bizora/auth";
import type { AppEnv } from "@bizora/config/env";
import { publicWebOrigin } from "@bizora/config/env";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  isHigherPrivilege,
  roleSchema,
} from "@bizora/contracts";
import { and, eq, gt, isNull } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import { resolveStaffShop } from "../../common/staff-shop.js";
import { resolveAssignableScope } from "../../common/tenant-scope.js";
import { supportAuditFields, type SupportActor } from "../../common/support-actor.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { invitations, memberships, userIdentities, userPhotos, users } from "../../db/schema.js";
import { APP_ENV, DB, EMAIL, LOGGER } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { AccountRecoveryService } from "../identity/account-recovery.service.js";
import type { EmailPort } from "../email/email.port.js";
import { renderEmail } from "../email/templates.js";
import { TenantRepository } from "../tenant/tenant.repository.js";
import type { Logger } from "pino";

@Injectable()
export class InvitationService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TenantRepository) private readonly tenants: TenantRepository,
    @Inject(EMAIL) private readonly email: EmailPort,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {}

  async invite(tenant: TenantContext, raw: unknown) {
    const payload = createInvitationSchema.parse(raw);
    if (isHigherPrivilege(payload.role, tenant.role)) {
      throw new ApiError("ROLE_ESCALATION_FORBIDDEN", "You cannot invite a role above your own.", 403);
    }

    const scoped = await this.resolveInviteScope(tenant, payload.businessId, payload.branchId ?? undefined);
    // Every invitation names a shop, or all shops; nobody choosing means the business's first shop (ADR-077). An
    // administrator for all shops still covers the whole organization, and so does an invitation sent before the
    // workspace has a business.
    const orgWide = !tenant.membershipBusinessId && ((payload.role === "ADMINISTRATOR" && payload.branchId === null) || !(scoped.businessId ?? tenant.businessId));
    const businessId = orgWide ? null : await this.assertBusiness(tenant, scoped.businessId ?? tenant.businessId);
    const branchId = businessId ? await resolveStaffShop(this.db, tenant, businessId, payload.branchId) : null;

    const email = payload.email?.toLowerCase() ?? null;
    const phoneE164 = payload.phoneE164 ?? null;
    if (email) {
      const existingUser = await this.findUserByEmail(email);
      if (existingUser) {
        // ADR-098: someone removed can be invited again; someone suspended is switched back on instead.
        const [existingMembership] = await this.db
          .select({ status: memberships.status })
          .from(memberships)
          .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.userId, existingUser.id)))
          .limit(1);
        if (existingMembership?.status === "INACTIVE") {
          throw new ApiError("MEMBER_SUSPENDED", "That person is suspended. Switch them back on from Staff instead of inviting them.", 409);
        }
        if (existingMembership && existingMembership.status !== "REMOVED") {
          throw new ApiError("ALREADY_MEMBER", "That user already belongs to this workspace.", 409);
        }
      }
    }

    const [pending] = await this.db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tenantId, tenant.tenantId),
          email ? eq(invitations.email, email) : eq(invitations.phoneE164, phoneE164 as string),
          eq(invitations.status, "PENDING"),
        ),
      )
      .limit(1);
    if (pending) {
      throw new ApiError(
        "DUPLICATE_INVITATION",
        email ? "A pending invitation already exists for that email." : "A pending invitation already exists for that WhatsApp number. Send it again from the list.",
        409,
      );
    }
    await this.entitlements.assertWithinLimit(tenant.tenantId, "max_staff");

    const token = randomBytes(32).toString("base64url");
    const id = newId();
    await this.db.insert(invitations).values({
      id,
      tenantId: tenant.tenantId,
      email,
      phoneE164,
      role: payload.role,
      businessId,
      branchId,
      receivesEnquiries: payload.receivesEnquiries ?? false,
      tokenHash: sha256Hex(token),
      status: "PENDING",
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      invitedBy: tenant.userId,
      createdBy: tenant.userId,
      updatedBy: tenant.userId,
    });

    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "users.invited",
      entityType: "invitation",
      entityId: id,
      correlationId: tenant.correlationId,
      businessId,
      branchId,
      metadata: { email, phoneE164, role: payload.role, allShops: branchId === null },
    });

    if (email) await this.deliverInvitation(email, token);
    return this.publicInvitation({ id, email, phoneE164, role: payload.role, businessId, branchId }, token);
  }

  list(tenantId: string) {
    return this.db.select().from(invitations).where(eq(invitations.tenantId, tenantId));
  }

  async revoke(tenant: TenantContext, invitationId: string) {
    const [updated] = await this.db
      .update(invitations)
      .set({ status: "REVOKED", updatedBy: tenant.userId })
      .where(
        and(
          eq(invitations.id, invitationId),
          eq(invitations.tenantId, tenant.tenantId),
          eq(invitations.status, "PENDING"),
        ),
      )
      .returning();
    if (!updated) {
      throw new ApiError("INVITATION_NOT_FOUND", "Invitation was not found.", 404);
    }
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "invitation.revoked",
      entityType: "invitation",
      entityId: invitationId,
      correlationId: tenant.correlationId,
    });
    return { id: updated.id, status: updated.status };
  }

  /** Bukzora support sends a pending invitation again with a fresh link (ADR-037). */
  async resendForSupport(invitationId: string, actor: SupportActor) {
    const [byWhatsApp] = await this.db.select({ id: invitations.id }).from(invitations).where(and(eq(invitations.id, invitationId), isNull(invitations.email))).limit(1);
    if (byWhatsApp) throw new ApiError("INVITATION_BY_WHATSAPP", "This invitation was sent by WhatsApp. The owner sends it again from Staff.", 409);
    const token = randomBytes(32).toString("base64url");
    const [updated] = await this.db
      .update(invitations)
      .set({ tokenHash: sha256Hex(token), expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), updatedBy: null })
      .where(and(eq(invitations.id, invitationId), eq(invitations.status, "PENDING")))
      .returning();
    if (!updated) throw new ApiError("INVITATION_NOT_FOUND", "Invitation was not found.", 404);
    if (!updated.email) {
      throw new ApiError("INVITATION_BY_WHATSAPP", "This invitation was sent by WhatsApp. The owner sends it again from Staff.", 409);
    }
    await this.audit.record({
      ...supportAuditFields(actor),
      tenantId: updated.tenantId,
      action: "invitation.resent",
      entityType: "invitation",
      entityId: updated.id,
      businessId: updated.businessId,
      branchId: updated.branchId,
    });
    await this.deliverInvitation(updated.email, token);
    return { id: updated.id, tenantId: updated.tenantId, email: updated.email, expiresAt: updated.expiresAt };
  }

  async resend(tenant: TenantContext, invitationId: string) {
    const token = randomBytes(32).toString("base64url");
    const [updated] = await this.db
      .update(invitations)
      .set({
        tokenHash: sha256Hex(token),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        updatedBy: tenant.userId,
      })
      .where(
        and(
          eq(invitations.id, invitationId),
          eq(invitations.tenantId, tenant.tenantId),
          eq(invitations.status, "PENDING"),
        ),
      )
      .returning();
    if (!updated) {
      throw new ApiError("INVITATION_NOT_FOUND", "Invitation was not found.", 404);
    }
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "invitation.resent",
      entityType: "invitation",
      entityId: updated.id,
      correlationId: tenant.correlationId,
      businessId: updated.businessId,
      branchId: updated.branchId,
    });
    if (updated.email) await this.deliverInvitation(updated.email, token);
    return this.publicInvitation(
      { id: updated.id, email: updated.email, phoneE164: updated.phoneE164, role: updated.role, businessId: updated.businessId, branchId: updated.branchId },
      token,
    );
  }

  /** Whether an invitation link needs the person to choose an email (sent by WhatsApp). Reveals nothing else (ADR-077). */
  async peek(raw: unknown) {
    const token = typeof raw === "object" && raw !== null && typeof (raw as { token?: unknown }).token === "string" ? (raw as { token: string }).token : "";
    if (token.length < 16) throw new ApiError("INVITATION_INVALID", "Invitation is invalid, expired, or already used.", 400);
    const [invitation] = await this.db
      .select({ email: invitations.email })
      .from(invitations)
      .where(and(eq(invitations.tokenHash, sha256Hex(token)), eq(invitations.status, "PENDING"), gt(invitations.expiresAt, new Date())))
      .limit(1);
    if (!invitation) throw new ApiError("INVITATION_INVALID", "Invitation is invalid, expired, or already used.", 400);
    return { needsEmail: invitation.email === null };
  }

  async accept(raw: unknown, correlationId: string) {
    const payload = acceptInvitationSchema.parse(raw);
    const tokenHash = sha256Hex(payload.token);
    const passwordHash = payload.password ? await hashPassword(payload.password) : null;
    let verifyNewEmail: { userId: string; email: string } | null = null;

    return this.db.transaction(async (tx) => {
      const [invitation] = await tx
        .update(invitations)
        .set({ status: "ACCEPTED", updatedAt: new Date() })
        .where(
          and(
            eq(invitations.tokenHash, tokenHash),
            eq(invitations.status, "PENDING"),
            gt(invitations.expiresAt, new Date()),
          ),
        )
        .returning();
      if (!invitation) {
        throw new ApiError("INVITATION_INVALID", "Invitation is invalid, expired, or already used.", 400);
      }

      // An email invitation proves the address. A WhatsApp invitation does not: the person chooses an email here,
      // proves an existing account with its password, and a new address is sent a check (ADR-077).
      const byWhatsApp = !invitation.email;
      const email = (invitation.email ?? payload.email ?? "").toLowerCase();
      if (!email) throw new ApiError("EMAIL_REQUIRED", "Enter the email you will sign in with.", 400, [{ field: "email", message: "Enter your email." }]);
      let user = (await tx.select().from(users).where(eq(users.email, email)).limit(1))[0];
      if (user && byWhatsApp) {
        if (!user.passwordHash) {
          throw new ApiError("USE_GOOGLE", "That email signs in with Google. Use Continue with Google on this page.", 400, [{ field: "email", message: "Use Continue with Google." }]);
        }
        if (!payload.password || !(await verifyPassword(user.passwordHash, payload.password))) {
          throw new ApiError("EXISTING_ACCOUNT", "That email already has a Bukzora account. Enter its password to join.", 400, [{ field: "password", message: "Enter the password for that account." }]);
        }
      }
      if (!user) {
        if (!passwordHash) {
          throw new ApiError("PASSWORD_REQUIRED", "A password is required to create your account.", 400);
        }
        const userId = newId();
        await tx.insert(users).values({
          id: userId,
          email,
          passwordHash,
          displayName: payload.displayName,
          emailVerifiedAt: byWhatsApp ? null : new Date(),
          createdBy: userId,
          updatedBy: userId,
        });
        user = (await tx.select().from(users).where(eq(users.id, userId)).limit(1))[0];
        if (byWhatsApp) verifyNewEmail = { userId, email };
      }
      if (byWhatsApp) await tx.update(invitations).set({ email }).where(eq(invitations.id, invitation.id));
      if (!user) {
        throw new ApiError("USER_CREATE_FAILED", "Unable to create the invited user.", 500);
      }

      const [existingMembership] = await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.tenantId, invitation.tenantId), eq(memberships.userId, user.id)))
        .limit(1);
      const membershipId = await this.joinWorkspace(tx, invitation, user.id, existingMembership);
      await tx
        .update(invitations)
        .set({ acceptedBy: user.id, updatedBy: user.id })
        .where(and(eq(invitations.id, invitation.id), eq(invitations.tenantId, invitation.tenantId)));

      return {
        user: { id: user.id, email: user.email, displayName: user.displayName },
        tenantId: invitation.tenantId,
        membershipId,
        role: roleSchema.parse(invitation.role),
        businessId: invitation.businessId,
        branchId: invitation.branchId,
      };
    }).then(async (result) => {
      await this.audit.record({
        tenantId: result.tenantId,
        actorUserId: result.user.id,
        action: "invitation.accepted",
        entityType: "membership",
        entityId: result.membershipId,
        correlationId,
        businessId: result.businessId,
        branchId: result.branchId,
      });
      if (verifyNewEmail) await this.sendVerification(verifyNewEmail.userId, verifyNewEmail.email);
      return {
        user: result.user,
        tenantId: result.tenantId,
        membershipId: result.membershipId,
        role: result.role,
      };
    });
  }

  async acceptWithProvider(
    token: string,
    profile: { provider: "google"; subject: string; email: string; emailVerified: boolean; displayName: string },
    correlationId: string,
  ) {
    const tokenHash = sha256Hex(token);
    const [pending] = await this.db
      .select()
      .from(invitations)
      .where(and(eq(invitations.tokenHash, tokenHash), eq(invitations.status, "PENDING"), gt(invitations.expiresAt, new Date())))
      .limit(1);
    if (!pending) {
      throw new ApiError("INVITATION_INVALID", "Invitation is invalid, expired, or already used.", 400);
    }
    // A WhatsApp invitation has no email: any Google account with a verified email may take it (ADR-077).
    const email = (pending.email ?? profile.email).toLowerCase();
    if (!profile.emailVerified || profile.email.toLowerCase() !== email) {
      throw new ApiError("INVITE_EMAIL_MISMATCH", "The sign-in email does not match this invitation.", 400);
    }

    const result = await this.db.transaction(async (tx) => {
      const [invitation] = await tx
        .update(invitations)
        .set({ status: "ACCEPTED", updatedAt: new Date() })
        .where(and(eq(invitations.id, pending.id), eq(invitations.status, "PENDING")))
        .returning();
      if (!invitation) {
        throw new ApiError("INVITATION_INVALID", "Invitation is invalid, expired, or already used.", 400);
      }
      let user = (await tx.select().from(users).where(eq(users.email, email)).limit(1))[0];
      if (!invitation.email) await tx.update(invitations).set({ email }).where(eq(invitations.id, invitation.id));
      if (!user) {
        const userId = newId();
        await tx.insert(users).values({
          id: userId,
          email,
          passwordHash: null,
          displayName: profile.displayName,
          emailVerifiedAt: new Date(),
          createdBy: userId,
          updatedBy: userId,
        });
        user = (await tx.select().from(users).where(eq(users.id, userId)).limit(1))[0];
      } else if (!user.emailVerifiedAt) {
        await tx.update(users).set({ emailVerifiedAt: new Date(), updatedBy: user.id }).where(eq(users.id, user.id));
      }
      if (!user) throw new ApiError("USER_CREATE_FAILED", "Unable to create the invited user.", 500);

      const [identity] = await tx
        .select()
        .from(userIdentities)
        .where(and(eq(userIdentities.provider, profile.provider), eq(userIdentities.providerSubject, profile.subject)))
        .limit(1);
      if (identity && identity.userId !== user.id) {
        throw new ApiError("IDENTITY_IN_USE", "That sign-in method is already used by another account.", 409);
      }
      if (!identity) {
        await tx.insert(userIdentities).values({
          id: newId(),
          userId: user.id,
          provider: profile.provider,
          providerSubject: profile.subject,
          email: profile.email.toLowerCase(),
        });
      } else {
        await tx.update(userIdentities).set({ lastUsedAt: new Date(), email: profile.email.toLowerCase() }).where(eq(userIdentities.id, identity.id));
      }

      const [existingMembership] = await tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.tenantId, invitation.tenantId), eq(memberships.userId, user.id)))
        .limit(1);
      const membershipId = await this.joinWorkspace(tx, invitation, user.id, existingMembership);
      await tx
        .update(invitations)
        .set({ acceptedBy: user.id, updatedBy: user.id })
        .where(eq(invitations.id, invitation.id));
      return { user, membershipId, invitation };
    });

    await this.audit.record({
      tenantId: result.invitation.tenantId,
      actorUserId: result.user.id,
      action: "invitation.accepted",
      entityType: "membership",
      entityId: result.membershipId,
      correlationId,
      businessId: result.invitation.businessId,
      branchId: result.invitation.branchId,
      metadata: { method: profile.provider },
    });
    await this.audit.record({
      tenantId: result.invitation.tenantId,
      actorUserId: result.user.id,
      action: "identity.linked",
      entityType: "user",
      entityId: result.user.id,
      correlationId,
      metadata: { provider: profile.provider },
    });
    return result.user;
  }

  async listPeople(tenantId: string) {
    const rows = await this.tenants.listMemberships(tenantId);
    const result = [];
    // Removed people have left (ADR-098); they stay in the activity log, not in the list.
    for (const membership of rows.filter((row) => row.status !== "REMOVED")) {
      const user = await this.findUserById(membership.userId);
      result.push({
        membershipId: membership.id,
        userId: membership.userId,
        email: user?.email ?? null,
        displayName: user?.displayName ?? null,
        /** person: signs in with their own email; staff: a PIN on the shop phone (ADR-077); username: ADR-122. */
        kind: user?.kind ?? "person",
        username: user?.username ?? null,
        /** ADR-122: a username login whose person has not yet chosen their own password. */
        firstSignInWaiting: user?.kind === "username" ? user.mustChangePassword : false,
        hasPhoto: user?.kind === "username" ? await this.hasPhoto(user.id) : false,
        phoneE164: membership.phoneE164 ?? null,
        role: membership.role,
        businessId: membership.businessId,
        branchId: membership.branchId,
        defaultBranchId: membership.defaultBranchId,
        status: membership.status,
        /** ADR-080: owners and managers always get storefront enquiries; others when chosen. */
        receivesEnquiries: membership.receivesEnquiries,
      });
    }
    return result;
  }

  private async hasPhoto(userId: string) {
    const [row] = await this.db.select({ userId: userPhotos.userId }).from(userPhotos).where(eq(userPhotos.userId, userId)).limit(1);
    return Boolean(row);
  }

  /**
   * The invited person joins. Someone removed earlier (ADR-098) comes back on their old membership, with the job and
   * shop of the new invitation, so their past sales stay theirs. Anyone else already here cannot join twice.
   */
  private async joinWorkspace(
    tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0],
    invitation: { tenantId: string; role: string; businessId: string | null; branchId: string | null; receivesEnquiries: boolean },
    userId: string,
    existing: typeof memberships.$inferSelect | undefined,
  ) {
    if (existing && existing.status !== "REMOVED") {
      throw new ApiError("ALREADY_MEMBER", "That user already belongs to this workspace.", 409);
    }
    const values = { role: invitation.role, businessId: invitation.businessId, branchId: invitation.branchId, receivesEnquiries: invitation.receivesEnquiries, status: "ACTIVE", updatedBy: userId };
    if (existing) {
      await tx
        .update(memberships)
        .set({ ...values, defaultBranchId: null, updatedAt: new Date() })
        .where(and(eq(memberships.tenantId, invitation.tenantId), eq(memberships.id, existing.id)));
      return existing.id;
    }
    const membershipId = newId();
    await tx.insert(memberships).values({ id: membershipId, tenantId: invitation.tenantId, userId, ...values, createdBy: userId });
    return membershipId;
  }

  private async deliverInvitation(email: string, token: string) {
    const link = `${publicWebOrigin(this.env)}/invite?token=${encodeURIComponent(token)}`;
    const rendered = renderEmail({
      title: "You're invited to a Bukzora workspace",
      paragraphs: ["Use the link to join. It expires in 7 days and works once."],
      actionLabel: "Accept invitation",
      actionUrl: link,
    });
    try {
      await this.email.send({ to: email, subject: "Join a Bukzora workspace", kind: "invitation", ...rendered });
    } catch (error) {
      this.logger.error({ email, err: error }, "invitation email was not sent");
    }
  }

  private publicInvitation(
    invitation: { id: string; email: string | null; phoneE164: string | null; role: string; businessId: string | null; branchId: string | null },
    token: string,
  ) {
    // A WhatsApp invitation goes from the inviter's own WhatsApp, so they get the link to send. The inviter can already
    // invite this role, so holding the link gives them nothing new (ADR-077).
    const link = `${publicWebOrigin(this.env)}/invite?token=${encodeURIComponent(token)}`;
    const whatsApp = invitation.phoneE164
      ? {
          href: `https://wa.me/${invitation.phoneE164.replace(/\D/g, "")}?text=${encodeURIComponent(`You're invited to work with us on Bukzora. Open this link to set up your sign-in. It works once and expires in 7 days: ${link}`)}`,
        }
      : undefined;
    return {
      ...invitation,
      token: this.env.INVITE_TOKEN_EXPOSE ? token : undefined,
      inviteUrl: this.env.INVITE_TOKEN_EXPOSE ? `/invite?token=${token}` : undefined,
      whatsApp,
    };
  }

  /** A new email chosen on a WhatsApp invitation gets the usual "verify your email" message. */
  private async sendVerification(userId: string, email: string) {
    try {
      const recovery = this.moduleRef.get(AccountRecoveryService, { strict: false });
      await recovery.sendVerification(userId, email);
    } catch (error) {
      this.logger.error({ userId, err: error }, "verification email after a WhatsApp invitation was not sent");
    }
  }

  private async resolveInviteScope(tenant: TenantContext, requestedBusinessId?: string, requestedBranchId?: string) {
    const scoped = resolveAssignableScope(tenant, { businessId: requestedBusinessId, branchId: requestedBranchId });
    if (scoped.branchId && !scoped.businessId) {
      const branch = await this.tenants.findBranch(tenant.tenantId, scoped.branchId);
      if (!branch) {
        throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
      }
      if (tenant.membershipBusinessId && branch.businessId !== tenant.membershipBusinessId) {
        throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
      }
      return { businessId: branch.businessId, branchId: scoped.branchId };
    }
    return scoped;
  }

  private async assertBusiness(tenant: TenantContext, businessId: string | null) {
    if (!businessId) return null;
    const business = await this.tenants.findBusiness(tenant.tenantId, businessId);
    if (!business) {
      throw new ApiError("FORBIDDEN", "Business is outside your membership scope.", 403);
    }
    return businessId;
  }

  private async assertBranch(tenant: TenantContext, branchId: string | null, businessId: string | null) {
    if (!branchId) return null;
    const branch = await this.tenants.findBranch(tenant.tenantId, branchId);
    if (!branch) {
      throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
    }
    if (businessId && branch.businessId !== businessId) {
      throw new ApiError("FORBIDDEN", "Branch does not belong to the selected business.", 403);
    }
    if (tenant.membershipBusinessId && branch.businessId !== tenant.membershipBusinessId) {
      throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
    }
    return branchId;
  }

  private async findUserByEmail(email: string) {
    const [row] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
    return row ?? null;
  }

  private async findUserById(id: string) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }
}
