import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { meterTenant } from "../../common/meter.js";
import type { Request } from "express";
import { ApiError } from "../../common/errors.js";
import { TENANT_CONTEXT_KEY, type TenantContext } from "../../common/tenant-context.js";
import { AUTH_IDENTITY_KEY } from "../identity/session.guard.js";
import { SessionService } from "../identity/session.service.js";
import { TenantRepository } from "./tenant.repository.js";

@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(TenantRepository) private readonly tenants: TenantRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<
      Request & { correlationId?: string; [TENANT_CONTEXT_KEY]?: TenantContext; [AUTH_IDENTITY_KEY]?: unknown }
    >();
    const identity = await this.sessions.requireIdentity(request);
    request[AUTH_IDENTITY_KEY] = identity;
    if (identity.claims.typ !== "access" || !identity.claims.org || !identity.claims.mid) {
      throw new ApiError("UNAUTHENTICATED", "Select a workspace to continue.", 401);
    }

    const membership = await this.tenants.findMembershipById(identity.claims.mid);
    if (!membership || membership.userId !== identity.claims.sub || membership.tenantId !== identity.claims.org) {
      throw new ApiError("UNAUTHENTICATED", "Membership is no longer valid.", 401);
    }

    // Bukzora suspended this business (ADR-071): the owner may still read and download; nothing may change, from any
    // session, device or queued offline work. Refused sync leaves the work waiting on the phone, so nothing is lost.
    const hold = await this.tenants.organizationHold(membership.tenantId);
    if (hold.hold === "suspended") assertAllowedWhileSuspended(request, membership.role);

    void request.headers["x-tenant-id"];
    void request.headers["x-organization-id"];
    void request.headers["x-business-id"];
    void request.headers["x-branch-id"];

    const claimedBusinessId = identity.claims.bid ?? null;
    const claimedBranchId = identity.claims.br ?? null;
    const sessionBusinessId = identity.session.businessId ?? claimedBusinessId;
    const sessionBranchId = identity.session.branchId ?? claimedBranchId;

    if (membership.businessId && claimedBusinessId && claimedBusinessId !== membership.businessId) {
      throw new ApiError("FORBIDDEN", "Business is outside your membership scope.", 403);
    }
    if (membership.branchId && claimedBranchId && claimedBranchId !== membership.branchId) {
      throw new ApiError("FORBIDDEN", "Branch is outside your membership scope.", 403);
    }

    // A PIN staff member set to all shops works in the shop of the shop phone they signed in on (ADR-077).
    const membershipBranchId = membership.branchId ?? (identity.session.deviceId ? (sessionBranchId ?? null) : null);
    const businessId = membership.businessId ?? sessionBusinessId ?? null;
    let branchId = membershipBranchId ?? sessionBranchId ?? null;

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
      // A shop closed since this sign-in (ADR-032): carry on in "all shops" rather than in a closed shop.
      if (branch.closedAt && !membershipBranchId) branchId = null;
      if (businessId && branch.businessId !== businessId) {
        throw new ApiError("FORBIDDEN", "Branch does not belong to the selected business.", 403);
      }
    }

    const permissions = await this.tenants.permissionsForRole(membership.role);

    meterTenant(membership.tenantId);
    request[TENANT_CONTEXT_KEY] = {
      userId: membership.userId,
      tenantId: membership.tenantId,
      businessId,
      branchId,
      membershipBusinessId: membership.businessId,
      membershipBranchId,
      membershipId: membership.id,
      role: membership.role as TenantContext["role"],
      permissions,
      correlationId: request.correlationId ?? "unknown",
      deviceId: identity.session.deviceId ?? null,
      actorType: identity.session.deviceId ? "STAFF_PIN" : "HUMAN",
    };
    return true;
  }
}

const SUSPENDED_READS_FOR_ANYONE = new Set(["/api/v1/auth/me", "/api/v1/support/reports"]);
/** Anyone may still tell Bukzora support about a problem (ADR-085); it records nothing in the business. */
const SUSPENDED_WRITES_FOR_ANYONE = new Set(["/api/v1/support/reports"]);

/**
 * What a suspended business may still do (ADR-071): an allow-list, so a new route is closed until someone opens it.
 * Everyone may load who they are (so the app can explain); the owner may read and download. Nothing else.
 */
export function assertAllowedWhileSuspended(request: { method: string; originalUrl?: string; url?: string }, role: string) {
  const path = (request.originalUrl ?? request.url ?? "").split("?")[0] ?? "";
  const reading = request.method === "GET" || request.method === "HEAD";
  if (reading && SUSPENDED_READS_FOR_ANYONE.has(path)) return;
  if (request.method === "POST" && SUSPENDED_WRITES_FOR_ANYONE.has(path)) return;
  if (reading && role === "OWNER") return;
  throw new ApiError(
    "BUSINESS_SUSPENDED",
    role === "OWNER"
      ? "Bukzora has suspended this business. You can still see and download its records. Contact Bukzora support to sort it out."
      : "Bukzora has suspended this business, so nothing can be recorded for now. Work saved on this phone is kept. Ask the owner.",
    403,
  );
}
