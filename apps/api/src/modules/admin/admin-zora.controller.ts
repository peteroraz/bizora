import { Controller, Get, Inject, Query, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { ZoraService } from "../zora/zora.service.js";
import { AdminCan, AdminGuard, type AdminRequest } from "./admin.guard.js";

/**
 * What people asked Zora (ADR-096): how many questions, how sure the answers were, which articles answered, and the
 * questions Zora could not answer or that people said did not help. Read by staff who read support cases.
 */
@Controller("api/admin/v1/zora")
@UseGuards(AdminGuard)
export class AdminZoraController {
  constructor(@Inject(ZoraService) private readonly zora: ZoraService) {}

  @Get()
  @AdminCan("cases.read")
  async report(@Query("days") days: string | undefined, @Req() req: AdminRequest) {
    const chosen = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
    return success(await this.zora.report(chosen), req.correlationId ?? "admin");
  }
}
