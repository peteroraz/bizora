import { Body, Controller, Get, Headers, Inject, Post, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { SupportService } from "./support.service.js";

/** Report a problem or an idea to Bukzora support (ADR-085). Anyone signed in to a business, any role. */
@Controller("api/v1/support")
@UseGuards(TenantGuard)
export class SupportController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Post("reports")
  async report(@CurrentTenant() tenant: TenantContext, @Body() body: unknown, @Headers("user-agent") userAgent?: string) {
    return success(await this.support.report(tenant, body, userAgent), tenant.correlationId);
  }

  @Get("reports")
  async mine(@CurrentTenant() tenant: TenantContext) {
    return success(await this.support.mine(tenant), tenant.correlationId);
  }
}
