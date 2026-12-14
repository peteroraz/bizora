import { Body, Controller, Get, HttpCode, Inject, Param, Post, StreamableFile, UseGuards } from "@nestjs/common";
import { Permission, success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequirePermissions } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { PlanRequestService } from "./plan-request.service.js";

/**
 * Asking Bukzora to upgrade, Bukzora's offer, accepting its terms, sending what was paid, and receipts (ADR-088,
 * ADR-097). For people who run the business.
 */
@Controller("api/v1/plan")
@UseGuards(TenantGuard, PermissionGuard)
@RequirePermissions(Permission.ORG_SETTINGS_MANAGE)
export class PlanController {
  constructor(@Inject(PlanRequestService) private readonly requests: PlanRequestService) {}

  @Get("options")
  async options(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.options(), tenant.correlationId);
  }

  @Get("request")
  async current(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.current(tenant.tenantId), tenant.correlationId);
  }

  @Post("request")
  async create(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.requests.create(tenant, body), tenant.correlationId);
  }

  @Post("request/cancel")
  @HttpCode(200)
  async cancel(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.cancel(tenant), tenant.correlationId);
  }

  @Post("request/terms")
  @HttpCode(200)
  async acceptTerms(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.requests.acceptTerms(tenant, body), tenant.correlationId);
  }

  @Post("request/payment")
  @HttpCode(200)
  async sendPayment(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.requests.sendPayment(tenant, body), tenant.correlationId);
  }

  @Post("request/new-offer")
  @HttpCode(200)
  async askNewOffer(@CurrentTenant() tenant: TenantContext) {
    return success(await this.requests.askNewOffer(tenant), tenant.correlationId);
  }

  @Get("payments/:paymentId/receipt")
  async receipt(@CurrentTenant() tenant: TenantContext, @Param("paymentId") paymentId: string) {
    const { pdf, fileName } = await this.requests.receipt(tenant.tenantId, paymentId, { allowVoided: false });
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `inline; filename="${fileName}"`, length: pdf.length });
  }
}
