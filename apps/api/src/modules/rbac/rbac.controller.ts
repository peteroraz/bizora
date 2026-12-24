import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { ThrottlerGuard } from "@nestjs/throttler";
import { MEMBERSHIP_STATUS_ACTIONS, Permission, success, type MembershipStatusAction } from "@bizora/contracts";
import type { Request } from "express";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "./permission.guard.js";
import { RequireAnyPermission, RequirePermissions } from "./permissions.js";
import { InvitationService } from "./invitation.service.js";
import { MembershipService } from "./membership.service.js";
import { TenantGuard } from "../tenant/tenant.guard.js";

@Controller("api/v1")
export class RbacController {
  constructor(
    @Inject(InvitationService) private readonly invitations: InvitationService,
    @Inject(MembershipService) private readonly members: MembershipService,
  ) {}

  @Get("memberships")
  @UseGuards(TenantGuard, PermissionGuard)
  @RequirePermissions(Permission.USERS_READ)
  async memberships(@CurrentTenant() tenant: TenantContext) {
    const items = await this.invitations.listPeople(tenant.tenantId);
    return success({ items }, tenant.correlationId);
  }

  /** Move someone to another shop, another job, or both (ADR-077). Who may change whom is checked inside. */
  @Patch("memberships/:id")
  @ConfirmItsYou("change_staff", { href: () => "/app/staff" })
  @UseGuards(TenantGuard, PermissionGuard)
  @RequireAnyPermission(Permission.USERS_MANAGE, Permission.STAFF_MANAGE)
  async updateMembership(@CurrentTenant() tenant: TenantContext, @Param("id", new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return success({ member: await this.members.update(tenant, id, body) }, tenant.correlationId);
  }

  /** ADR-098: suspend, switch back on (reactivate) or remove someone. Who may change whom is checked inside. */
  @Post("memberships/:id/:action")
  @ConfirmItsYou("change_staff", { href: () => "/app/staff" })
  @HttpCode(200)
  @UseGuards(TenantGuard, PermissionGuard)
  @RequireAnyPermission(Permission.USERS_MANAGE, Permission.STAFF_MANAGE)
  async setMembershipStatus(
    @CurrentTenant() tenant: TenantContext,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Param("action") action: string,
    @Body() body: unknown,
  ) {
    if (!(MEMBERSHIP_STATUS_ACTIONS as readonly string[]).includes(action)) throw new NotFoundException();
    return success({ member: await this.members.setStatus(tenant, id, action as MembershipStatusAction, body) }, tenant.correlationId);
  }

  @Get("invitations")
  @UseGuards(TenantGuard, PermissionGuard)
  @RequirePermissions(Permission.USERS_READ)
  async listInvitations(@CurrentTenant() tenant: TenantContext) {
    const items = await this.invitations.list(tenant.tenantId);
    return success(
      {
        items: items.map((item) => ({
          id: item.id,
          email: item.email,
          phoneE164: item.phoneE164,
          role: item.role,
          status: item.status,
          businessId: item.businessId,
          branchId: item.branchId,
          expiresAt: item.expiresAt,
        })),
      },
      tenant.correlationId,
    );
  }

  @Post("invitations")

  @ConfirmItsYou("invite_staff", { href: () => "/app/staff" })
  @UseGuards(TenantGuard, PermissionGuard)
  @RequirePermissions(Permission.USERS_INVITE)
  async invite(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    const invitation = await this.invitations.invite(tenant, body);
    return success({ invitation }, tenant.correlationId);
  }

  @Post("invitations/:id/revoke")
  @UseGuards(TenantGuard, PermissionGuard)
  @RequirePermissions(Permission.USERS_INVITE)
  async revoke(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    const invitation = await this.invitations.revoke(tenant, id);
    return success({ invitation }, tenant.correlationId);
  }

  @Post("invitations/:id/resend")
  @UseGuards(TenantGuard, PermissionGuard)
  @RequirePermissions(Permission.USERS_INVITE)
  async resend(@CurrentTenant() tenant: TenantContext, @Param("id") id: string) {
    const invitation = await this.invitations.resend(tenant, id);
    return success({ invitation }, tenant.correlationId);
  }

  @Post("invitations/peek")
  @UseGuards(ThrottlerGuard)
  async peek(@Body() body: unknown, @Req() req: Request & { correlationId?: string }) {
    return success(await this.invitations.peek(body), req.correlationId ?? "unknown");
  }

  @Post("invitations/accept")
  @UseGuards(ThrottlerGuard)
  async accept(@Body() body: unknown, @Req() req: Request & { correlationId?: string }) {
    const result = await this.invitations.accept(body, req.correlationId ?? "unknown");
    return success(result, req.correlationId ?? "unknown");
  }
}
