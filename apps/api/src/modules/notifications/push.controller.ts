import { Body, Controller, Delete, Get, HttpCode, Inject, Post, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { PushService } from "./push.service.js";

/** Phone alerts (ADR-083): each person turns them on and off for their own phone. */
@Controller("api/v1/push")
@UseGuards(TenantGuard)
export class PushController {
  constructor(@Inject(PushService) private readonly push: PushService) {}

  /** The key browsers need to turn alerts on; null while phone alerts are not set up. */
  @Get("key")
  key(@CurrentTenant() tenant: TenantContext) {
    return success({ publicKey: this.push.publicKey() }, tenant.correlationId);
  }

  @Post("subscriptions")
  @HttpCode(200)
  async subscribe(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.push.subscribe(tenant, body), tenant.correlationId);
  }

  @Delete("subscriptions")
  @HttpCode(200)
  async unsubscribe(@CurrentTenant() tenant: TenantContext, @Body() body: unknown) {
    return success(await this.push.unsubscribe(tenant, body), tenant.correlationId);
  }
}
