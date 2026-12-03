import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, StreamableFile, UseGuards } from "@nestjs/common";
import { success } from "@bizora/contracts";
import { AdminCasesService } from "./admin-cases.service.js";
import { AdminCan, AdminGuard, CurrentAdmin, requestMeta, type AdminRequest } from "./admin.guard.js";
import type { AdminStaffMember } from "./admin-session.service.js";

const actor = (admin: AdminStaffMember, req: AdminRequest) => ({ staffId: admin.staffId, staffEmail: admin.email, ip: requestMeta(req).ip });
const ok = (req: AdminRequest) => req.correlationId ?? "admin";

/** The support inbox (ADR-085): cases, notes, replies to traders, and tags on businesses. */
@Controller("api/admin/v1")
@UseGuards(AdminGuard)
export class AdminCasesController {
  constructor(@Inject(AdminCasesService) private readonly cases: AdminCasesService) {}

  @Get("cases")
  @AdminCan("cases.read")
  async list(@Query() query: Record<string, string>, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.list(query, admin), ok(req));
  }

  @Post("cases")
  @AdminCan("cases.act")
  async open(@Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.open(body, actor(admin, req)), ok(req));
  }

  @Get("cases/:id")
  @AdminCan("cases.read")
  async get(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.cases.get(id), ok(req));
  }

  @Patch("cases/:id")
  @AdminCan("cases.act")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.update(id, body, actor(admin, req)), ok(req));
  }

  @Post("cases/:id/notes")
  @HttpCode(200)
  @AdminCan("cases.act")
  async note(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.note(id, body, actor(admin, req)), ok(req));
  }

  @Get("cases/:id/reports/:reportId/screenshot")
  @AdminCan("cases.act")
  @Header("Cache-Control", "private, no-store")
  async screenshot(@Param("id", ParseUUIDPipe) id: string, @Param("reportId", ParseUUIDPipe) reportId: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    const picture = await this.cases.screenshot(id, reportId, actor(admin, req));
    return new StreamableFile(picture.data, { type: picture.type, disposition: "inline" });
  }

  @Get("businesses/:id/support")
  @AdminCan("cases.read")
  async business(@Param("id", ParseUUIDPipe) id: string, @Req() req: AdminRequest) {
    return success(await this.cases.business(id), ok(req));
  }

  @Post("businesses/:id/notes")
  @HttpCode(200)
  @AdminCan("cases.act")
  async businessNote(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.businessNote(id, body, actor(admin, req)), ok(req));
  }

  @Post("businesses/:id/tags")
  @HttpCode(200)
  @AdminCan("cases.act")
  async tag(@Param("id", ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.tag(id, body, actor(admin, req)), ok(req));
  }

  @Delete("businesses/:id/tags/:tag")
  @AdminCan("cases.act")
  async untag(@Param("id", ParseUUIDPipe) id: string, @Param("tag") tag: string, @CurrentAdmin() admin: AdminStaffMember, @Req() req: AdminRequest) {
    return success(await this.cases.untag(id, tag, actor(admin, req)), ok(req));
  }

  @Get("tags")
  @AdminCan("cases.read")
  async tags(@Req() req: AdminRequest) {
    return success(await this.cases.tags(), ok(req));
  }

  @Get("tags/:tag")
  @AdminCan("cases.read")
  async tagged(@Param("tag") tag: string, @Req() req: AdminRequest) {
    return success(await this.cases.tagged(tag), ok(req));
  }
}
