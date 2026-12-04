import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { AdminBillingService } from "./admin-billing.service.js";
import { AdminPlanRequestsService } from "./admin-plan-requests.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, requestMeta, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const actor = (admin: AdminStaffMember, req: AdminRequest) => ({ staffId: admin.staffId, staffEmail: admin.email, ip: requestMeta(req).ip });
const ok = (req: AdminRequest) => req.correlationId ?? "admin";

/** Plans, payments and subscriptions (ADR-087). Super admins and Finance change them; everyone else can see plans. */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminBillingController {
  constructor(@Inject(AdminBillingService) private readonly billing: AdminBillingService) {}

  @Get("plans")
  @AdminCan("plans.read")
  async plans(@Req() req: AdminRequest) {
    return success(await this.billing.plans(), ok(req));
  }

  @Post("plans")
  @AdminCan("plans.manage")
  async createPlan(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.createPlan(body, actor(admin, req)), ok(req));
  }

  @Patch("plans/:code")
  @AdminCan("plans.manage")
  async updatePlan(@Param("code") code: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.updatePlan(code, body, actor(admin, req)), ok(req));
  }

  @Put("plans/:code/prices")
  @AdminCan("plans.manage")
  async setPrices(@Param("code") code: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.setPrices(code, body, actor(admin, req)), ok(req));
  }

  @Get("businesses/:id/billing")
  @AdminCan("billing.read")
  async business(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.billing.business(id), ok(req));
  }

  @Post("businesses/:id/payments")
  @AdminCan("billing.manage")
  async recordPayment(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.recordPayment(id, body, actor(admin, req)), ok(req));
  }

  @Post("businesses/:id/payments/:paymentId/void")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async voidPayment(@Param("id", ParseUUIDPipe) id: string, @Param("paymentId", ParseUUIDPipe) paymentId: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.voidPayment(id, paymentId, body, actor(admin, req)), ok(req));
  }

  @Get("businesses/:id/payments/:paymentId/proof")
  @AdminCan("billing.read")
  @Header("Cache-Control", "private, no-store")
  async proof(@Param("id", ParseUUIDPipe) id: string, @Param("paymentId", ParseUUIDPipe) paymentId: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const file = await this.billing.proof(id, paymentId, actor(admin, req));
    return new StreamableFile(file.data, { type: file.type, disposition: "inline" });
  }

  @Post("businesses/:id/subscriptions")
  @AdminCan("billing.manage")
  async start(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.startSubscription(id, body, actor(admin, req)), ok(req));
  }

  @Post("businesses/:id/subscriptions/:subscriptionId/end")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async end(@Param("id", ParseUUIDPipe) id: string, @Param("subscriptionId", ParseUUIDPipe) subscriptionId: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.billing.endSubscription(id, subscriptionId, body, actor(admin, req)), ok(req));
  }
}

/** Upgrade requests, offers, receipts and Bizora's own details (ADR-088). Finance and super admins only. */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminPlanRequestsController {
  constructor(@Inject(AdminPlanRequestsService) private readonly requests: AdminPlanRequestsService) {}

  @Get("plan-requests")
  @AdminCan("billing.read")
  async list(@Query("show") show: string | undefined, @Req() req: AdminRequest) {
    return success(await this.requests.list(show === "all" ? "all" : "open"), ok(req));
  }

  @Post("plan-requests/:id/offers")
  @AdminCan("billing.manage")
  async offer(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.requests.offer(id, body, actor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/close")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async close(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.requests.close(id, body, actor(admin, req)), ok(req));
  }

  @Get("billing-settings")
  @AdminCan("billing.read")
  async settings(@Req() req: AdminRequest) {
    return success(await this.requests.settings(), ok(req));
  }

  @Put("billing-settings")
  @AdminCan("billing.manage")
  async saveSettings(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.requests.saveSettings(body, actor(admin, req)), ok(req));
  }

  @Get("businesses/:id/payments/:paymentId/receipt")
  @AdminCan("billing.read")
  async receipt(@Param("id", ParseUUIDPipe) id: string, @Param("paymentId") paymentId: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const { pdf, fileName } = await this.requests.receipt(id, paymentId, actor(admin, req));
    return new StreamableFile(pdf, { type: "application/pdf", disposition: `inline; filename="${fileName}"`, length: pdf.length });
  }
}
