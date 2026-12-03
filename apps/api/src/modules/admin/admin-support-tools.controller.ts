import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { AdminSupportToolsService } from "./admin-support-tools.service.js";
import { AdminCan, AdminGuard, type AdminRequest } from "./admin.guard.js";

const ok = (req: AdminRequest) => req.correlationId ?? "admin";

/** Support tools (ADR-086): support codes and sale numbers, a business's timeline, Needs attention, emails sent. */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminSupportToolsController {
  constructor(@Inject(AdminSupportToolsService) private readonly tools: AdminSupportToolsService) {}

  @Get("lookup")
  @AdminCan("businesses.read")
  async lookup(@Query("q") q: string | undefined, @Req() req: AdminRequest) {
    return success(await this.tools.lookup(typeof q === "string" ? q.slice(0, 60) : ""), ok(req));
  }

  @Get("attention")
  @AdminCan("businesses.read")
  async attention(@Req() req: AdminRequest) {
    return success(await this.tools.attention(), ok(req));
  }

  @Get("businesses/:id/timeline")
  @AdminCan("businesses.read")
  async timeline(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.tools.timeline(id), ok(req));
  }

  @Get("people/:id/emails")
  @AdminCan("people.read")
  async emails(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.tools.emails(id), ok(req));
  }

  @Get("people/:id/emails/:emailId/status")
  @AdminCan("people.read")
  async emailStatus(@Param("id", ParseUUIDPipe) id: string, @Param("emailId", ParseUUIDPipe) emailId: string, @Req() req: AdminRequest) {
    return success(await this.tools.emailStatus(id, emailId), ok(req));
  }
}
