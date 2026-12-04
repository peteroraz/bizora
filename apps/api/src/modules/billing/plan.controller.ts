import { Body, Controller, Get, Inject, Param, Post, StreamableFile, UseGuards } from "@nestjs/common";
import { Permission, success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { PlanRequestService } from "./plan-request.service.js";

/** Asking Bizora to upgrade, Bizora's offer, "I've paid", and receipts (ADR-088). For people who run the business. */
@Controller("api/v1/plan")
@UseGuards(TenantGuard, PermissionGuard)
export class PlanController {
  constructor(@Inject(PlanRequestService) private readonly requests: PlanRequestService) {}

  @Get("options")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async options(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.options(), tenant.correlationId);
  }

  @Get("request")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async current(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.current(tenant.tenantId), tenant.correlationId);
  }

  @Post("request")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async create(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.requests.create(tenant, body), tenant.correlationId);
  }

  @Post("request/cancel")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async cancel(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.cancel(tenant), tenant.correlationId);
  }

  @Post("request/paid")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async paid(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.requests.paid(tenant, body), tenant.correlationId);
  }

  @Get("payments/:paymentId/receipt")
  @RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
  async receipt(@CurrentTenant() tenant: TenantContext, @Param("paymentId") paymentId: string) {
    const { pdf, fileName } = await this.requests.receipt(tenant.tenantId, paymentId, { allowVoided: false });
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `inline; filename="${fileName}"`, length: pdf.length });
  }
}
