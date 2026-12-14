import { Body, Controller, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { success, uuidSchema } from "@bizora/contracts";
import { StaffInboxService } from "../staff-inbox/staff-inbox.service.js";
import { AdminBillingService } from "./admin-billing.service.js";
import { AdminPlanRequestsService } from "./admin-plan-requests.service.js";
import { AdminUpgradesService } from "./admin-upgrades.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, requestMeta, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const actor = (admin: AdminStaffMember, req: AdminRequest) => ({ staffId: admin.staffId, staffEmail: admin.email, ip: requestMeta(req).ip });
const ok = (req: AdminRequest) => req.correlationId ?? "admin";
const upgradeActor = (admin: AdminStaffMember, req: AdminRequest) => ({ staffId: admin.staffId, staffEmail: admin.email, name: admin.name, roles: admin.roles, ip: requestMeta(req).ip });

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

/** Upgrade requests, offers, receipts and Bukzora's own details (ADR-088). Finance and super admins only. */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminPlanRequestsController {
  constructor(
    @Inject(AdminPlanRequestsService) private readonly requests: AdminPlanRequestsService,
    @Inject(AdminUpgradesService) private readonly upgrades: AdminUpgradesService,
    @Inject(StaffInboxService) private readonly inbox: StaffInboxService,
  ) {}

  @Get("plan-requests")
  @AdminCan("billing.read")
  async list(@Query("show") show: string | undefined, @Req() req: AdminRequest) {
    return success(await this.requests.list(show === "all" ? "all" : "open"), ok(req));
  }

  /** ADR-097: one request, everything about it and its business, what this person may do, and (auditors) its timeline. */
  @Get("plan-requests/:id")
  @AdminCan("billing.read")
  async detail(@Param("id") id: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.detail(id, upgradeActor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/offer")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async offer(@Param("id") id: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.offer(id, upgradeActor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/send-back")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async sendBack(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.sendBack(id, body, upgradeActor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/record")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async record(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.record(id, body, upgradeActor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/confirm")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async confirm(@Param("id") id: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.confirm(id, upgradeActor(admin, req)), ok(req));
  }

  @Post("plan-requests/:id/reject")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async reject(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.reject(id, body, upgradeActor(admin, req)), ok(req));
  }

  @Get("plan-requests/:id/evidence/:evidenceId")
  @AdminCan("billing.read")
  async evidence(@Param("id") id: string, @Param("evidenceId") evidenceId: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const file = await this.upgrades.evidenceFile(id, evidenceId, upgradeActor(admin, req));
    return new StreamableFile(file.data, { type: file.type, disposition: "inline", length: file.data.length });
  }

  @Post("plan-requests/:id/close")
  @HttpCode(200)
  @AdminCan("billing.manage")
  async close(@Param("id") id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.requests.close(id, body, { ...actor(admin, req), name: admin.name }), ok(req));
  }

  /** ADR-097: Bukzora's payment conditions and refund policy, in versions. */
  @Get("billing-terms")
  @AdminCan("billing.read")
  async terms(@Req() req: AdminRequest) {
    return success(await this.upgrades.terms(), ok(req));
  }

  @Post("billing-terms")
  @AdminCan("terms.manage")
  async saveTerms(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.upgrades.saveTerms(body, upgradeActor(admin, req)), ok(req));
  }

  /** ADR-097: a staff member's own notifications. */
  @Get("notifications")
  @AdminCan("inbox.read")
  async notifications(@CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.inbox.mine(admin.staffId), ok(req));
  }

  @Post("notifications/read")
  @HttpCode(200)
  @AdminCan("inbox.read")
  async readNotifications(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const ids = (body as { ids?: unknown } | null)?.ids;
    const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && uuidSchema.safeParse(id).success).slice(0, 100) : null;
    return success(await this.inbox.read(admin.staffId, list), ok(req));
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
