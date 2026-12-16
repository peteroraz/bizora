import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { AdminSpacePlansService } from "./admin-space-plans.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, requestMeta, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const actor = (admin: AdminStaffMember, req: AdminRequest) => ({ staffId: admin.staffId, staffEmail: admin.email, ip: requestMeta(req).ip });
const ok = (req: AdminRequest) => req.correlationId ?? "admin";

/** My Books and Cooperatives plans, and a person's pilot switches and My Books plan (ADR-108). */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminSpacePlansController {
  constructor(@Inject(AdminSpacePlansService) private readonly plans: AdminSpacePlansService) {}

  @Get("space-plans")
  @AdminCan("plans.read")
  async list(@Req() req: AdminRequest) {
    return success(await this.plans.plans(), ok(req));
  }

  @Post("space-plans")
  @AdminCan("plans.manage")
  async create(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.plans.createPlan(body, actor(admin, req)), ok(req));
  }

  @Patch("space-plans/:code")
  @AdminCan("plans.manage")
  async update(@Param("code") code: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.plans.updatePlan(code, body, actor(admin, req)), ok(req));
  }

  @Put("space-plans/:code/prices")
  @AdminCan("plans.manage")
  async prices(@Param("code") code: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.plans.setPrices(code, body, actor(admin, req)), ok(req));
  }

  @Get("people/:id/spaces")
  @AdminCan("people.read")
  async person(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.plans.person(id), ok(req));
  }

  @Put("people/:id/features")
  @AdminCan("limits.manage")
  async feature(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.plans.setFeature(id, body, actor(admin, req)), ok(req));
  }

  @Put("people/:id/my-books-plan")
  @AdminCan("limits.manage")
  async plan(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.plans.setPlan(id, body, actor(admin, req)), ok(req));
  }
}
