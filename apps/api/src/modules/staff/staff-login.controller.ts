import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { Permission, success } from "@bizora/contracts";
import type { Request, Response } from "express";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequireAnyPermission, RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { StaffLoginService } from "./staff-login.service.js";

const meta = (req: Request) => ({ ip: req.ip ?? null, userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 512) : null });

/** Staff who sign in with a username (ADR-122). Who may do what, and what waits for approval, is checked inside. */
@Controller("api/v1/staff-logins")
@UseGuards(TenantGuard, PermissionGuard)
export class StaffLoginController {
  constructor(@Inject(StaffLoginService) private readonly logins: StaffLoginService) {}

  @Post()

  @ConfirmItsYou("staff_login", { href: () => "/app/staff" })
  @RequireAnyPermission(Permission.USERS_MANAGE, Permission.STAFF_MANAGE)
  async create(@CurrentTenant() tenant: TenantContext, @Body() body: unknown, @Req() req: Request) {
    return success({ login: await this.logins.create(tenant, body, meta(req)) }, tenant.correlationId);
  }

  @Get("requests")
  @RequirePermissions(Permission.USERS_MANAGE)
  async waiting(@CurrentTenant() tenant: TenantContext) {
    return success({ items: await this.logins.waiting(tenant) }, tenant.correlationId);
  }

  @Post("requests/:id/:decision")

  @ConfirmItsYou("approve", { alert: false })
  @HttpCode(200)
  @RequirePermissions(Permission.USERS_MANAGE)
  async decide(@CurrentTenant() tenant: TenantContext, @Param("id", new ParseUUIDPipe()) id: string, @Param("decision") decision: string, @Req() req: Request) {
    if (decision !== "approve" && decision !== "refuse") throw new NotFoundException();
    return success({ request: await this.logins.decide(tenant, id, decision, meta(req)) }, tenant.correlationId);
  }

  @Post(":membershipId/reset")

  @ConfirmItsYou("staff_login", { href: () => "/app/staff" })
  @HttpCode(200)
  @RequireAnyPermission(Permission.USERS_MANAGE, Permission.STAFF_MANAGE)
  async reset(@CurrentTenant() tenant: TenantContext, @Param("membershipId", new ParseUUIDPipe()) membershipId: string, @Req() req: Request) {
    return success({ login: await this.logins.reset(tenant, membershipId, meta(req)) }, tenant.correlationId);
  }

  @Get(":membershipId/photo")
  @RequirePermissions(Permission.USERS_READ)
  async photo(@CurrentTenant() tenant: TenantContext, @Param("membershipId", new ParseUUIDPipe()) membershipId: string, @Res() res: Response) {
    const photo = await this.logins.photo(tenant, membershipId);
    res.setHeader("Content-Type", photo.mimeType);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(photo.bytes);
  }
}
