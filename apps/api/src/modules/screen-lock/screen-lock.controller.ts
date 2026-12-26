import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "./confirm-its-you.js";
import { Permission, success } from "@bizora/contracts";
import type { Request } from "express";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { AUTH_IDENTITY_KEY, SessionGuard } from "../identity/session.guard.js";
import type { SessionService } from "../identity/session.service.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { ScreenLockService } from "./screen-lock.service.js";

type AuthedRequest = Request & { correlationId?: string; [AUTH_IDENTITY_KEY]?: Awaited<ReturnType<SessionService["requireIdentity"]>> };

function identityOf(req: AuthedRequest) {
  const identity = req[AUTH_IDENTITY_KEY];
  if (!identity) throw new Error("Missing identity");
  return identity;
}

function metaOf(req: AuthedRequest) {
  return {
    correlationId: req.correlationId ?? "screen-lock",
    ip: req.ip ?? null,
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
  };
}

/**
 * The person's screen lock (ADR-125). While a sign-in is locked, only the status, unlock, lock and sign-out routes
 * answer (SessionService.requireIdentity); setting up a PIN or a fingerprint needs the lock open and proof it's them.
 *
 * Not behind the sign-in rate limit (ThrottlerGuard, per network address): the status is read on every page load, and
 * the phones of a shop often share one address, so they used up the limit and could not unlock. Every route here needs
 * a sign-in already, and guessing is stopped by the lock itself: 5 wrong tries end the sign-in.
 */
@Controller("api/v1/auth/screen-lock")
@UseGuards(SessionGuard)
export class ScreenLockController {
  constructor(@Inject(ScreenLockService) private readonly lock: ScreenLockService) {}

  @Get()
  async status(@Req() req: AuthedRequest) {
    return success(await this.lock.status(identityOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("lock")
  @HttpCode(200)
  async lockNow(@Req() req: AuthedRequest) {
    return success(await this.lock.lock(identityOf(req), metaOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("unlock/options")
  @HttpCode(200)
  async unlockOptions(@Req() req: AuthedRequest) {
    return success(await this.lock.unlockOptions(identityOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("unlock")
  @HttpCode(200)
  async unlock(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.unlock(identityOf(req), body, metaOf(req)), req.correlationId ?? "screen-lock");
  }

  @Put("pin")
  async setPin(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.setPin(identityOf(req), body, metaOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("pin/remove")
  @HttpCode(200)
  async removePin(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.removePin(identityOf(req), body, metaOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("passkeys/options")
  @HttpCode(200)
  async passkeyStart(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.passkeyStart(identityOf(req), body), req.correlationId ?? "screen-lock");
  }

  @Post("passkeys")
  async passkeyFinish(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.passkeyFinish(identityOf(req), body, metaOf(req)), req.correlationId ?? "screen-lock");
  }

  @Post("passkeys/:id/remove")
  @HttpCode(200)
  async removePasskey(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return success(await this.lock.removePasskey(identityOf(req), id, body, metaOf(req)), req.correlationId ?? "screen-lock");
  }

  /** Asks "Confirm it's you" before a download the browser fetches by itself, such as the receipts ZIP (ADR-126). */
  @Post("confirmed")
  @HttpCode(200)
  @ConfirmItsYou("download", { alert: false })
  confirmed() {
    return success({ confirmed: true }, "screen-lock");
  }

  @Put("minutes")
  async minutes(@Req() req: AuthedRequest, @Body() body: unknown) {
    return success(await this.lock.setPersonalMinutes(identityOf(req), body, metaOf(req)), req.correlationId ?? "screen-lock");
  }
}

/** The business's rule (ADR-125): everyone in the business may see it; the owner and administrators set it. */
@Controller("api/v1/organizations/current/screen-lock")
@UseGuards(TenantGuard, PermissionGuard)
export class ScreenLockRuleController {
  constructor(@Inject(ScreenLockService) private readonly lock: ScreenLockService) {}

  @Get()
  async rule(@CurrentTenant() tenant: TenantContext) {
    return success(await this.lock.ruleOf(tenant.tenantId), tenant.correlationId);
  }

  @Put()

  @ConfirmItsYou("change_lock_rule", { href: () => "/app/settings?tab=security" })
  @RequirePermissions(Permission.TENANT_MANAGE)
  async setRule(@CurrentTenant() tenant: TenantContext, @Body() body: unknown, @Req() req: Request) {
    return success(
      await this.lock.setRule(tenant.tenantId, tenant.userId, body, {
        correlationId: tenant.correlationId,
        ip: req.ip ?? null,
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
        businessId: tenant.businessId,
        branchId: tenant.branchId,
      }),
      tenant.correlationId,
    );
  }
}
