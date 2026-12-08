import { Body, Controller, HttpCode, Inject, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { ZoraService } from "./zora.service.js";

/** Basic Zora's questions (ADR-096). Anyone signed in to a business, any role; each person marks only their own. */
@Controller("api/v1/zora")
@UseGuards(TenantGuard)
export class ZoraController {
  constructor(@Inject(ZoraService) private readonly zora: ZoraService) {}

  @Post("questions")
  @HttpCode(201)
  async ask(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.zora.record(tenant, body), tenant.correlationId);
  }

  @Post("questions/:id/feedback")
  @HttpCode(200)
  async feedback(@CurrentTenant() tenant: TenantContext, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return success(await this.zora.feedback(tenant, id, body), tenant.correlationId);
  }
}
