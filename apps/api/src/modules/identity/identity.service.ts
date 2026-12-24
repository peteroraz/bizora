import { EntitlementService } from "../entitlements/entitlement.service.js";
import { FeatureService } from "../entitlements/feature.service.js";
import { Inject, Injectable } from "@nestjs/common";
import { hashPassword, verifyPassword } from "@bizora/auth";
import type { AppEnv } from "@bizora/config/env";
import {
  changePasswordSchema,
  createOrganizationSchema,
  loginRequestSchema,
  registerRequestSchema,
  acceptTermsSchema,
  TERMS_VERSION,
  selectContextRequestSchema,
  type AuthWorkspace,
  type RegisterRequest,
  type SignupIntent,
  type Role,
  type WorkspaceOption,
  firstPasswordSchema,
  isStaffUsername,
} from "@bizora/contracts";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { uniqueHandle } from "../../common/handles.js";
import { newId, slugify } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { branches, businesses, memberships, organizations, sessions, termsAcceptances, userIdentities, users } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { TenantRepository } from "../tenant/tenant.repository.js";
import { AccountRecoveryService } from "./account-recovery.service.js";
import type { OauthProfile } from "./oauth.service.js";
import { SessionService, type IssuedTokens } from "./session.service.js";

export type AuthMeta = { correlationId: string; ip?: string | null; userAgent?: string | null };

export type AuthPayload = {
  user: { id: string; email: string | null; displayName: string };
  needsWorkspaceSelection: boolean;
  needsOrganizationSetup: boolean;
  workspaces: WorkspaceOption[];
  accessToken: string | null;
  refreshToken: string | null;
  tenant: {
    tenantId: string;
    businessId: string | null;
    branchId: string | null;
    membershipId: string;
    role: string;
  } | null;
  /** Set when the person is signed in without a business (ADR-106): what they wanted to do first. */
  signupIntent?: SignupIntent | null;
};

@Injectable()
export class IdentityService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(TenantRepository) private readonly tenants: TenantRepository,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AccountRecoveryService) private readonly recovery: AccountRecoveryService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(FeatureService) private readonly features: FeatureService,
  ) {}

  async register(input: RegisterRequest, meta: AuthMeta): Promise<AuthPayload> {
    const payload = registerRequestSchema.parse(input);
    const existing = await this.findUserByEmail(payload.email);
    if (existing) {
      throw new ApiError("EMAIL_IN_USE", "An account with this email already exists.", 409);
    }
    if (payload.intent !== "business") return this.registerAccount(payload, meta);
    const { organizationName, countryCode } = payload;
    if (!organizationName || !countryCode) {
      // The schema already requires both for a business; this keeps the types honest.
      throw new ApiError("VALIDATION_FAILED", "Enter your business name and country.", 400);
    }

    const defaults = await this.countryDefaults(countryCode);
    const baseCurrencyCode = payload.baseCurrencyCode ?? defaults.baseCurrencyCode;
    const timezone = payload.timezone ?? defaults.timezone;
    const userId = newId();
    const tenantId = newId();
    const businessId = newId();
    const branchId = newId();
    const membershipId = newId();
    const passwordHash = await hashPassword(payload.password);
    const slug = `${slugify(organizationName) || "org"}-${tenantId.slice(0, 8)}`;

    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id: userId,
        email: payload.email.toLowerCase(),
        passwordHash,
        displayName: payload.displayName,
        signupIntent: "business",
        createdBy: userId,
        updatedBy: userId,
      });
      await tx.insert(organizations).values({
        id: tenantId,
        name: organizationName,
        slug,
        handle: await uniqueHandle(tx, organizationName, tenantId),
        createdBy: userId,
        updatedBy: userId,
      });
      await this.entitlements.assignDefaultPlan(tenantId, tx);
      if (payload.acceptTerms === true) {
        // The owner ticked "I agree to the Terms of use" on the sign-up form (ADR-039).
        await tx.insert(termsAcceptances).values({
          id: newId(),
          userId,
          tenantId,
          version: TERMS_VERSION,
          method: "sign_up",
          ip: meta.ip ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
        });
      }
      await tx.insert(businesses).values({
        id: businessId,
        tenantId,
        name: organizationName,
        countryCode,
        baseCurrencyCode,
        timezone,
        industryCode: payload.industryCode ?? null,
        createdBy: userId,
        updatedBy: userId,
      });
      await tx.insert(branches).values({
        id: branchId,
        tenantId,
        businessId,
        name: "Main",
        createdBy: userId,
        updatedBy: userId,
      });
      await tx.insert(memberships).values({
        id: membershipId,
        tenantId,
        userId,
        role: "OWNER",
        businessId: null,
        branchId: null,
        status: "ACTIVE",
        createdBy: userId,
        updatedBy: userId,
      });
    });

    await this.audit.record({
      tenantId,
      actorUserId: userId,
      action: "identity.register",
      entityType: "organization",
      entityId: tenantId,
      correlationId: meta.correlationId,
      businessId,
      branchId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    const session = await this.issueWorkspaceSession({
      userId,
      email: payload.email.toLowerCase(),
      displayName: payload.displayName,
      tenantId,
      businessId,
      branchId,
      membershipId,
      role: "OWNER",
      meta,
    });
    await this.recovery.sendVerification(userId, payload.email.toLowerCase());
    return session;
  }

  /**
   * An account without a business, for My Books and Cooperatives (ADR-106). It signs in like any other account but
   * holds no workspace, so every business route refuses it (TenantGuard needs a workspace session). The person can
   * add a business later with POST /auth/organization.
   */
  private async registerAccount(payload: ReturnType<typeof registerRequestSchema.parse>, meta: AuthMeta): Promise<AuthPayload> {
    const userId = newId();
    const email = payload.email.toLowerCase();
    const passwordHash = await hashPassword(payload.password);
    await this.db.transaction(async (tx) => {
      await tx.insert(users).values({
        id: userId,
        email,
        passwordHash,
        displayName: payload.displayName,
        signupIntent: payload.intent,
        createdBy: userId,
        updatedBy: userId,
      });
      if (payload.acceptTerms === true) {
        await tx.insert(termsAcceptances).values({
          id: newId(),
          userId,
          tenantId: null,
          version: TERMS_VERSION,
          method: "sign_up",
          ip: meta.ip ?? null,
          userAgent: meta.userAgent?.slice(0, 512) ?? null,
        });
      }
    });
    await this.audit.record({
      tenantId: null,
      actorUserId: userId,
      action: "identity.register_account",
      entityType: "user",
      entityId: userId,
      correlationId: meta.correlationId,
      metadata: { intent: payload.intent },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    const tokens = await this.accountSession(userId, meta);
    await this.recovery.sendVerification(userId, email);
    return {
      user: { id: userId, email, displayName: payload.displayName },
      needsWorkspaceSelection: false,
      needsOrganizationSetup: false,
      workspaces: [],
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tenant: null,
      signupIntent: payload.intent,
    };
  }

  /** A signed-in session with no workspace (ADR-106). Business routes refuse it; account routes accept it. */
  private accountSession(userId: string, meta: AuthMeta) {
    return this.sessions.issue({
      userId,
      tenantId: null,
      membershipId: null,
      businessId: null,
      branchId: null,
      typ: "preauth",
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  /** The signed-in person's account, with or without a business (ADR-106). */
  async account(userId: string) {
    const user = await this.findUserById(userId);
    if (!user) throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    if (user.kind !== "person") throw new ApiError("FORBIDDEN", "Shop staff sign in on a shop phone only.", 403);
    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      },
      signupIntent: user.signupIntent ?? null,
      workspaces: await this.listWorkspaces(user.id),
    };
  }

  private async countryDefaults(code: string) {
    const country = await this.tenants.findCountry(code);
    if (!country) {
      throw new ApiError("COUNTRY_UNKNOWN", "That country is not available.", 400);
    }
    const pack = await this.tenants.findCountryPack(code);
    if (pack) {
      return {
        baseCurrencyCode: pack.defaultCurrencyCode.trim(),
        timezone: pack.defaultTimezone,
      };
    }
    const timezone = country.timezones[0];
    if (!timezone) {
      throw new ApiError("COUNTRY_UNKNOWN", "That country is not available.", 400);
    }
    return {
      baseCurrencyCode: country.defaultCurrencyCode.trim(),
      timezone,
    };
  }

  async login(raw: unknown, meta: AuthMeta): Promise<AuthPayload> {
    const payload = loginRequestSchema.parse(raw);
    // ADR-122: staff with no email sign in with a username like ada@vigofoods.
    const identifier = payload.email.trim().toLowerCase();
    if (isStaffUsername(identifier)) return this.usernameLogin(identifier, payload.password, meta);
    const user = await this.findUserByEmail(payload.email);
    if (!user?.passwordHash || user.kind !== "person" || !(await verifyPassword(user.passwordHash, payload.password))) {
      throw new ApiError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401);
    }
    return this.establishSession(user, meta, "password");
  }

  async establishSession(
    user: { id: string; email: string | null; displayName: string; kind?: string; signupIntent?: SignupIntent | null },
    meta: AuthMeta,
    method: "password" | "google",
  ): Promise<AuthPayload> {
    // Shop staff (no email) only ever sign in with a PIN on an enrolled shop device.
    if (user.kind === "staff" || (!user.email && user.kind !== "username")) {
      throw new ApiError("INVALID_CREDENTIALS", "This account signs in with a PIN on a shop device.", 401);
    }
    const workspaces = await this.listWorkspaces(user.id);
    // A username login belongs to one business and has no account of its own (ADR-122).
    if (user.kind === "username" && workspaces.length === 0) await this.assertUsernameMayEnter(user.id);
    if (workspaces.length === 0) {
      // ADR-098: say so plainly when the only business they worked for suspended them. Any membership that is held
      // (not active, not removed) counts, so only people removed from a business, or who never had one, get the
      // account-only sign-in below (ADR-106).
      const [suspended] = await this.db
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.userId, user.id), notInArray(memberships.status, ["ACTIVE", "REMOVED"])))
        .limit(1);
      if (suspended) {
        throw new ApiError("ACCESS_SUSPENDED", "Your access to this business is suspended. Ask the owner to switch you back on.", 403);
      }
      // No business (ADR-106): signed in to their account only, with a password or Google alike. The app offers to
      // set up a business; My Books and Cooperatives work from this session once they exist.
      await this.auditLogin(user.id, null, meta, method);
      const tokens = await this.accountSession(user.id, meta);
      return {
        user: { id: user.id, email: user.email, displayName: user.displayName },
        needsWorkspaceSelection: false,
        needsOrganizationSetup: true,
        workspaces: [],
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tenant: null,
        signupIntent: user.signupIntent ?? null,
      };
    }

    const only = workspaces[0];
    await this.auditLogin(user.id, workspaces.length === 1 && only ? only.organizationId : null, meta, method);

    if (workspaces.length > 1) {
      const tokens = await this.sessions.issue({
        userId: user.id,
        tenantId: null,
        membershipId: null,
        businessId: null,
        branchId: null,
        typ: "preauth",
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      return {
        user: { id: user.id, email: user.email, displayName: user.displayName },
        needsWorkspaceSelection: true,
        needsOrganizationSetup: false,
        workspaces,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        tenant: null,
      };
    }

    if (!only) {
      throw new ApiError("NO_MEMBERSHIP", "This user has no tenant membership.", 403);
    }
    const selected = await this.defaultSelectedScope(only, { useDefaultShop: true });
    return this.issueWorkspaceSession({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      tenantId: only.organizationId,
      businessId: selected.businessId,
      branchId: selected.branchId,
      membershipId: only.membershipId,
      role: only.role,
      meta,
    });
  }

  async selectContext(userId: string, sessionId: string, raw: unknown, meta: AuthMeta): Promise<AuthPayload> {
    const payload = selectContextRequestSchema.parse(raw);
    // A staff PIN session is bound to its shop device; switching context must not mint an unbound session.
    const actor = await this.findUserById(userId);
    if (!actor || actor.kind === "staff") {
      throw new ApiError("FORBIDDEN", "Shop staff cannot switch workspace.", 403);
    }
    const membership = await this.tenants.findMembership(payload.organizationId, userId);
    if (!membership) {
      throw new ApiError("FORBIDDEN", "You cannot switch into that tenant.", 403);
    }
    if (membership.businessId && payload.businessId && payload.businessId !== membership.businessId) {
      throw new ApiError("FORBIDDEN", "Business is outside your membership scope.", 403);
    }
    if (membership.branchId && payload.branchId && payload.branchId !== membership.branchId) {
      throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
    }
    const selected = await this.defaultSelectedScope({
      organizationId: membership.tenantId,
      organizationName: "",
      membershipId: membership.id,
      role: membership.role as Role,
      businessId: membership.businessId ?? payload.businessId ?? null,
      businessName: null,
      branchId: membership.branchId ?? payload.branchId ?? null,
      branchName: null,
      // Choosing a workspace opens in the person's default shop; choosing a business or "all shops" does not.
    }, { useDefaultShop: !payload.businessId });
    const businessId = selected.businessId;
    const branchId = selected.branchId;
    if (businessId) {
      const business = await this.tenants.findBusiness(membership.tenantId, businessId);
      if (!business) {
        throw new ApiError("FORBIDDEN", "Business is outside the authenticated tenant.", 403);
      }
    }
    if (branchId) {
      const branch = await this.tenants.findBranch(membership.tenantId, branchId);
      if (!branch) {
        throw new ApiError("FORBIDDEN", "Branch is outside the authenticated tenant.", 403);
      }
      if (businessId && branch.businessId !== businessId) {
        throw new ApiError("FORBIDDEN", "Branch does not belong to the selected business.", 403);
      }
    }
    const user = await this.findUserById(userId);
    if (!user) {
      throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    }
    // The sign-in goes on in the chosen workspace (ADR-125): when it began, and when it was last opened, carry over.
    const continuesFrom = await this.sessions.familyOf(sessionId, userId);
    await this.sessions.revoke(sessionId, userId);
    return this.issueWorkspaceSession({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      tenantId: membership.tenantId,
      businessId,
      branchId,
      membershipId: membership.id,
      role: membership.role,
      meta,
      continuesFrom,
    });
  }

  async refresh(rawToken: string, meta: AuthMeta & { deviceToken?: string | null }) {
    const tokens = await this.sessions.refresh(rawToken, meta);
    return tokens;
  }

  async logout(userId: string, sessionId: string) {
    await this.sessions.revoke(sessionId, userId);
  }

  async changePassword(userId: string, raw: unknown) {
    const payload = changePasswordSchema.parse(raw);
    const user = await this.findUserById(userId);
    if (!user) {
      throw new ApiError("INVALID_CREDENTIALS", "Current password is incorrect.", 401);
    }
    if (user.kind === "staff") {
      throw new ApiError("FORBIDDEN", "Shop staff use a PIN. Ask the owner to reset it.", 403);
    }
    if (user.passwordHash) {
      if (!payload.currentPassword || !(await verifyPassword(user.passwordHash, payload.currentPassword))) {
        throw new ApiError("INVALID_CREDENTIALS", "Current password is incorrect.", 401);
      }
    }
    await this.db
      .update(users)
      .set({ passwordHash: await hashPassword(payload.newPassword), updatedBy: userId })
      .where(eq(users.id, userId));
  }

  async me(userId: string, tenantId: string) {
    const user = await this.findUserById(userId);
    const organization = await this.tenants.findOrganization(tenantId);
    const membership = await this.tenants.findMembership(tenantId, userId);
    return {
      user: user
        ? {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
            kind: user.kind,
            /** ADR-122: staff who sign in with a username. */
            username: user.username ?? null,
          }
        : null,
      organization,
      membership,
      workspaces: await this.listWorkspaces(userId),
      onboardingCompleted: Boolean(organization?.onboardingCompletedAt),
      // Switches for this business (ADR-045); the app hides what is off.
      features: await this.features.all(tenantId),
      // Owners must accept the current Terms of use before using the app (ADR-039).
      termsVersion: TERMS_VERSION,
      termsRequired: user?.kind === "person" && membership?.role === "OWNER" && !(await this.hasAcceptedTerms(userId)),
    };
  }

  async hasAcceptedTerms(userId: string) {
    const [row] = await this.db
      .select({ id: termsAcceptances.id })
      .from(termsAcceptances)
      .where(and(eq(termsAcceptances.userId, userId), eq(termsAcceptances.version, TERMS_VERSION)))
      .limit(1);
    return Boolean(row);
  }

  /** The owner accepts the Terms of use in the app (ADR-039). Accepting twice changes nothing. */
  async acceptTerms(userId: string, tenantId: string, raw: unknown, meta: AuthMeta) {
    acceptTermsSchema.parse(raw ?? {});
    await this.db
      .insert(termsAcceptances)
      .values({ id: newId(), userId, tenantId, version: TERMS_VERSION, method: "in_app", ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 512) ?? null })
      .onConflictDoNothing();
    await this.audit.record({
      tenantId,
      actorUserId: userId,
      actorType: "HUMAN",
      action: "terms.accepted",
      entityType: "user",
      entityId: userId,
      correlationId: meta.correlationId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { version: TERMS_VERSION },
    });
    return { version: TERMS_VERSION, accepted: true };
  }

  async listWorkspaces(userId: string): Promise<WorkspaceOption[]> {
    const rows = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.status, "ACTIVE")));
    const result: WorkspaceOption[] = [];
    for (const membership of rows) {
      const organization = await this.tenants.findOrganization(membership.tenantId);
      const business = membership.businessId
        ? await this.tenants.findBusiness(membership.tenantId, membership.businessId)
        : null;
      const branch = membership.branchId
        ? await this.tenants.findBranch(membership.tenantId, membership.branchId)
        : null;
      result.push({
        organizationId: membership.tenantId,
        organizationName: organization?.name ?? "Workspace",
        membershipId: membership.id,
        role: membership.role as Role,
        businessId: membership.businessId,
        businessName: business?.name ?? null,
        branchId: membership.branchId,
        branchName: branch?.name ?? null,
      });
    }
    return result;
  }

  async listAuthWorkspaces(userId: string): Promise<AuthWorkspace[]> {
    const workspaces = await this.listWorkspaces(userId);
    return workspaces
      .map((workspace) => ({
        organizationId: workspace.organizationId,
        organizationName: workspace.organizationName,
        role: workspace.role,
        businessName: workspace.businessName,
        branchName: workspace.branchName,
      }))
      .sort(
        (left, right) =>
          left.organizationName.localeCompare(right.organizationName) || left.role.localeCompare(right.role),
      );
  }

  async createOrganization(userId: string, raw: unknown, meta: AuthMeta, fromSessionId?: string): Promise<AuthPayload> {
    const payload = createOrganizationSchema.parse(raw);
    const user = await this.findUserById(userId);
    if (!user) throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    if (user.kind !== "person") throw new ApiError("FORBIDDEN", "Shop staff cannot create a workspace.", 403);
    const existing = await this.listWorkspaces(userId);
    if (existing.length > 0) {
      throw new ApiError("WORKSPACE_EXISTS", "This account already belongs to a workspace.", 409);
    }
    const defaults = await this.countryDefaults(payload.countryCode);
    const baseCurrencyCode = payload.baseCurrencyCode ?? defaults.baseCurrencyCode;
    const timezone = payload.timezone ?? defaults.timezone;
    const tenantId = newId();
    const businessId = newId();
    const branchId = newId();
    const membershipId = newId();
    const slug = `${slugify(payload.organizationName) || "org"}-${tenantId.slice(0, 8)}`;
    await this.db.transaction(async (tx) => {
      await tx.insert(organizations).values({
        id: tenantId,
        name: payload.organizationName,
        slug,
        handle: await uniqueHandle(tx, payload.organizationName, tenantId),
        createdBy: userId,
        updatedBy: userId,
      });
      await this.entitlements.assignDefaultPlan(tenantId, tx);
      await tx.insert(businesses).values({
        id: businessId,
        tenantId,
        name: payload.organizationName,
        countryCode: payload.countryCode,
        baseCurrencyCode,
        timezone,
        industryCode: payload.industryCode ?? null,
        createdBy: userId,
        updatedBy: userId,
      });
      await tx.insert(branches).values({
        id: branchId,
        tenantId,
        businessId,
        name: "Main",
        createdBy: userId,
        updatedBy: userId,
      });
      await tx.insert(memberships).values({
        id: membershipId,
        tenantId,
        userId,
        role: "OWNER",
        businessId: null,
        branchId: null,
        status: "ACTIVE",
        createdBy: userId,
        updatedBy: userId,
      });
    });
    await this.audit.record({
      tenantId,
      actorUserId: userId,
      action: "identity.workspace_created",
      entityType: "organization",
      entityId: tenantId,
      correlationId: meta.correlationId,
      businessId,
      branchId,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return this.issueWorkspaceSession({
      userId,
      email: user.email,
      displayName: user.displayName,
      tenantId,
      businessId,
      branchId,
      membershipId,
      role: "OWNER",
      meta,
      // The sign-in goes on in the new business (ADR-125).
      continuesFrom: fromSessionId ? await this.sessions.familyOf(fromSessionId, userId) : null,
    });
  }

  async resolveOauthUser(profile: OauthProfile, meta: AuthMeta) {
    const identity = await this.findIdentity(profile.provider, profile.subject);
    if (identity) {
      await this.db.update(userIdentities).set({ lastUsedAt: new Date(), email: profile.email }).where(eq(userIdentities.id, identity.id));
      const user = await this.findUserById(identity.userId);
      if (!user) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
      return user;
    }
    const existing = await this.findUserByEmail(profile.email);
    if (existing) {
      if (!profile.emailVerified) {
        throw new ApiError("OAUTH_LINK_REQUIRED", "Sign in with your password, then link this provider from Settings.", 409);
      }
      if (!existing.emailVerifiedAt) {
        await this.claimUnverifiedAccount(existing.id, profile, meta);
        const claimed = await this.findUserById(existing.id);
        if (!claimed) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
        return claimed;
      }
      await this.insertIdentity(existing.id, profile);
      await this.auditLink(existing.id, profile, meta);
      return existing;
    }
    if (!profile.emailVerified) {
      throw new ApiError(
        "OAUTH_EMAIL_UNVERIFIED",
        "Your provider didn't confirm this email; register with email and password instead",
        400,
      );
    }
    const userId = newId();
    await this.db.insert(users).values({
      id: userId,
      email: profile.email,
      passwordHash: null,
      displayName: profile.displayName,
      emailVerifiedAt: new Date(),
      createdBy: userId,
      updatedBy: userId,
    });
    await this.insertIdentity(userId, profile);
    await this.auditLink(userId, profile, meta);
    const created = await this.findUserById(userId);
    if (!created) throw new ApiError("OAUTH_REJECTED", "Sign-in could not be completed.", 400);
    return created;
  }

  async linkIdentity(userId: string, profile: OauthProfile, meta: AuthMeta) {
    const owner = await this.findUserById(userId);
    if (!owner || owner.kind !== "person") {
      throw new ApiError("FORBIDDEN", "Shop staff sign in with a PIN only.", 403);
    }
    if (!profile.emailVerified) {
      throw new ApiError("OAUTH_REJECTED", "That provider did not confirm the email address.", 400);
    }
    const identity = await this.findIdentity(profile.provider, profile.subject);
    if (identity && identity.userId !== userId) {
      throw new ApiError("IDENTITY_IN_USE", "That sign-in method is already used by another account.", 409);
    }
    if (identity) {
      await this.db.update(userIdentities).set({ lastUsedAt: new Date(), email: profile.email }).where(eq(userIdentities.id, identity.id));
      return;
    }
    await this.insertIdentity(userId, profile);
    await this.auditLink(userId, profile, meta);
  }

  async unlinkIdentity(userId: string, provider: string, meta: AuthMeta) {
    if (provider !== "google") {
      throw new ApiError("IDENTITY_NOT_FOUND", "That sign-in method is not linked.", 404);
    }
    const user = await this.findUserById(userId);
    if (!user) throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    const identities = await this.db.select().from(userIdentities).where(eq(userIdentities.userId, userId));
    const target = identities.find((item) => item.provider === provider);
    if (!target) throw new ApiError("IDENTITY_NOT_FOUND", "That sign-in method is not linked.", 404);
    const methods = identities.length + (user.passwordHash ? 1 : 0);
    if (methods <= 1) {
      throw new ApiError("LAST_SIGN_IN_METHOD", "Keep at least one way to sign in.", 400);
    }
    await this.db.delete(userIdentities).where(eq(userIdentities.id, target.id));
    await this.audit.record({
      actorUserId: userId,
      action: "identity.unlinked",
      entityType: "user_identity",
      entityId: target.id,
      correlationId: meta.correlationId,
      metadata: { provider },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  async security(userId: string, sessionId: string) {
    const user = await this.findUserById(userId);
    if (!user) throw new ApiError("UNAUTHENTICATED", "User was not found.", 401);
    const identities = await this.db.select().from(userIdentities).where(eq(userIdentities.userId, userId));
    const [active, currentFamily] = await Promise.all([this.sessions.listActive(userId), this.sessions.familyOf(sessionId, userId)]);
    const began = await this.sessions.beganAt(userId);
    return {
      hasPassword: Boolean(user.passwordHash),
      emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
      identities: identities
        .filter((item) => item.provider === "google")
        .map((item) => ({
          id: item.id,
          provider: item.provider,
          email: item.email,
          lastUsedAt: item.lastUsedAt.toISOString(),
        })),
      sessions: active.map((item) => ({
        id: item.id,
        // When the sign-in began; each renewal is a new row, so the newest row's time is when it was last used.
        createdAt: (began.get(item.familyId) ?? item.createdAt).toISOString(),
        lastUsedAt: item.createdAt.toISOString(),
        userAgent: item.userAgent,
        ip: item.ip,
        current: item.id === sessionId || item.familyId === currentFamily,
      })),
    };
  }

  /** Ends one of the person's other sign-ins. Their own current one is signed out with Sign out, not here. */
  async revokeSession(userId: string, currentSessionId: string, targetId: string, meta: AuthMeta) {
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) throw new ApiError("NOT_FOUND", "That sign-in was not found.", 404);
    const [target, currentFamily] = await Promise.all([this.sessions.familyOf(targetId, userId), this.sessions.familyOf(currentSessionId, userId)]);
    if (!target) throw new ApiError("NOT_FOUND", "That sign-in was not found.", 404);
    if (target === currentFamily) throw new ApiError("CURRENT_SIGN_IN", "This is the sign-in you are using. Use Sign out instead.", 400);
    await this.sessions.revoke(targetId, userId);
    await this.audit.record({
      actorUserId: userId,
      action: "identity.sign_in_ended",
      entityType: "user",
      entityId: userId,
      correlationId: meta.correlationId,
      metadata: { signIn: target },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { ok: true };
  }

  async revokeOtherSessions(userId: string, sessionId: string) {
    await this.sessions.revokeOthers(userId, sessionId);
    return { ok: true };
  }

  private async issueWorkspaceSession(input: {
    userId: string;
    email: string | null;
    displayName: string;
    tenantId: string;
    businessId: string | null;
    branchId: string | null;
    membershipId: string;
    role: string;
    meta: AuthMeta;
    /** The sign-in this one goes on from, when someone moves to a workspace (ADR-125). */
    continuesFrom?: string | null;
  }): Promise<AuthPayload> {
    const tokens: IssuedTokens = await this.sessions.issue({
      continuesFrom: input.continuesFrom ?? null,
      userId: input.userId,
      tenantId: input.tenantId,
      membershipId: input.membershipId,
      businessId: input.businessId,
      branchId: input.branchId,
      typ: "access",
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
    });
    return {
      user: { id: input.userId, email: input.email, displayName: input.displayName },
      needsWorkspaceSelection: false,
      needsOrganizationSetup: false,
      workspaces: await this.listWorkspaces(input.userId),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tenant: {
        tenantId: input.tenantId,
        businessId: input.businessId,
        branchId: input.branchId,
        membershipId: input.membershipId,
        role: input.role,
      },
    };
  }

  private async defaultSelectedScope(workspace: WorkspaceOption, options: { useDefaultShop?: boolean } = {}) {
    let businessId = workspace.businessId;
    let branchId = workspace.branchId;
    // The shop this person's Bukzora opens in, when they may work in more than one (ADR-032).
    if (!branchId && options.useDefaultShop) {
      const membership = await this.tenants.findMembershipById(workspace.membershipId);
      const preferred = membership?.defaultBranchId ? await this.tenants.findBranch(workspace.organizationId, membership.defaultBranchId) : null;
      if (preferred && !preferred.closedAt && (!businessId || preferred.businessId === businessId)) {
        businessId = preferred.businessId;
        branchId = preferred.id;
      }
    }
    if (!businessId) {
      const items = await this.tenants.listBusinesses(workspace.organizationId);
      if (items.length === 1 && items[0]) {
        businessId = items[0].id;
      }
    }
    if (businessId && !branchId) {
      const branchRows = await this.tenants.listBranches({
        tenantId: workspace.organizationId,
        businessId,
        membershipBusinessId: workspace.businessId,
        membershipBranchId: workspace.branchId,
      });
      if (branchRows.length === 1 && branchRows[0]) {
        branchId = branchRows[0].id;
      }
    }
    return { businessId, branchId };
  }

  private async auditLogin(userId: string, tenantId: string | null, meta: AuthMeta, method: string) {
    await this.audit.record({
      tenantId,
      actorUserId: userId,
      action: "identity.login",
      entityType: "user",
      entityId: userId,
      correlationId: meta.correlationId,
      metadata: { method },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  private async auditLink(userId: string, profile: OauthProfile, meta: AuthMeta) {
    await this.audit.record({
      actorUserId: userId,
      action: "identity.linked",
      entityType: "user",
      entityId: userId,
      correlationId: meta.correlationId,
      metadata: { provider: profile.provider, subject: profile.subject },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  }

  private async claimUnverifiedAccount(userId: string, profile: OauthProfile, meta: AuthMeta) {
    await this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date(), passwordHash: null, updatedBy: userId })
        .where(eq(users.id, userId));
      await tx.delete(userIdentities).where(eq(userIdentities.userId, userId));
      await tx.insert(userIdentities).values({
        id: newId(),
        userId,
        provider: profile.provider,
        providerSubject: profile.subject,
        email: profile.email,
      });
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      await this.audit.record(
        {
          actorUserId: userId,
          action: "identity.takeover_protection",
          entityType: "user",
          entityId: userId,
          correlationId: meta.correlationId,
          metadata: { provider: profile.provider, subject: profile.subject },
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
  }

  private async findIdentity(provider: string, subject: string) {
    const [row] = await this.db
      .select()
      .from(userIdentities)
      .where(and(eq(userIdentities.provider, provider), eq(userIdentities.providerSubject, subject)))
      .limit(1);
    return row ?? null;
  }

  private async insertIdentity(userId: string, profile: OauthProfile) {
    await this.db.insert(userIdentities).values({
      id: newId(),
      userId,
      provider: profile.provider,
      providerSubject: profile.subject,
      email: profile.email,
    });
  }

  /**
   * ADR-122: a username sign-in. A password made by someone else must be replaced first: the person is sent to
   * choose their own, and nothing opens until they have.
   */
  private async usernameLogin(username: string, password: string, meta: AuthMeta): Promise<AuthPayload> {
    const [user] = await this.db.select().from(users).where(and(eq(users.username, username), eq(users.kind, "username"))).limit(1);
    if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, password))) {
      throw new ApiError("INVALID_CREDENTIALS", "Username or password is incorrect.", 401);
    }
    await this.assertUsernameMayEnter(user.id);
    if (user.mustChangePassword) {
      this.assertTemporaryStillWorks(user);
      throw new ApiError("PASSWORD_CHANGE_REQUIRED", "Choose your own password to continue.", 403);
    }
    return this.establishSession(user, meta, "password");
  }

  /** ADR-122: the first sign-in with a temporary password, which is replaced by the person's own. */
  async firstPassword(raw: unknown, meta: AuthMeta): Promise<AuthPayload> {
    const payload = firstPasswordSchema.parse(raw);
    const [user] = await this.db.select().from(users).where(and(eq(users.username, payload.username), eq(users.kind, "username"))).limit(1);
    if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, payload.temporaryPassword))) {
      throw new ApiError("INVALID_CREDENTIALS", "Username or temporary password is incorrect.", 401);
    }
    await this.assertUsernameMayEnter(user.id);
    if (!user.mustChangePassword) throw new ApiError("CONFLICT", "You already chose your password. Sign in with it.", 409);
    this.assertTemporaryStillWorks(user);
    if (payload.newPassword === payload.temporaryPassword) {
      throw new ApiError("VALIDATION_ERROR", "Choose a password different from the temporary one.", 400, [{ field: "newPassword", message: "Choose a different password." }]);
    }
    const passwordHash = await hashPassword(payload.newPassword);
    // Only the password that was checked is replaced, so a reset made meanwhile is not undone.
    const changed = await this.db
      .update(users)
      .set({ passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null, updatedAt: new Date(), updatedBy: user.id })
      .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash), eq(users.mustChangePassword, true)))
      .returning({ id: users.id });
    if (changed.length === 0) throw new ApiError("CONFLICT", "Your password was just changed. Ask your owner or manager for a new one.", 409);
    await this.sessions.revokeAllForUser(user.id);
    await this.audit.record({
      tenantId: null,
      actorUserId: user.id,
      action: "staff_login.password_chosen",
      entityType: "user",
      entityId: user.id,
      correlationId: meta.correlationId ?? "unknown",
      metadata: {},
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    });
    return this.establishSession(user, meta, "password");
  }

  /** A username login works only while its place in the business is active. */
  private async assertUsernameMayEnter(userId: string) {
    const rows = await this.db.select({ status: memberships.status }).from(memberships).where(eq(memberships.userId, userId));
    if (rows.some((row) => row.status === "ACTIVE")) return;
    if (rows.some((row) => row.status === "PENDING")) {
      throw new ApiError("LOGIN_WAITING", "Your login is waiting for the owner's approval. Try again once they have approved it.", 403);
    }
    if (rows.some((row) => row.status === "INACTIVE")) {
      throw new ApiError("ACCESS_SUSPENDED", "Your access to this business is suspended. Ask the owner to switch you back on.", 403);
    }
    throw new ApiError("ACCESS_ENDED", "This login no longer works. Ask the business owner if you need a new one.", 403);
  }

  private assertTemporaryStillWorks(user: { temporaryPasswordExpiresAt: Date | null }) {
    if (user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt.getTime() < Date.now()) {
      throw new ApiError("PASSWORD_EXPIRED", "This temporary password has expired. Ask your owner or manager for a new one.", 401);
    }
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
