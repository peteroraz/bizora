import { Body, Controller, Get, HttpCode, Inject, Logger, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { CAPTURE_STREAM_TYPE, Permission, success, type CaptureResult, type CaptureStreamEvent } from "@bizora/contracts";
import type { Request, Response } from "express";
import { ApiError } from "../../common/errors.js";
import { CurrentTenant, type TenantContext } from "../../common/tenant-context.js";
import { PermissionGuard } from "../rbac/permission.guard.js";
import { RequireAnyPermission } from "../rbac/permissions.js";
import { TenantGuard } from "../tenant/tenant.guard.js";
import { CaptureService, type CaptureOptions } from "./capture.service.js";

const CAN_CAPTURE = [Permission.PRODUCTS_MANAGE, Permission.SALES_CREATE, Permission.STOCK_RECEIVE, Permission.BANK_RECONCILE];

/** Set before the body is read (bootstrap), so the upload can be timed (ADR-119). */
export const RECEIVED_AT = Symbol.for("bukzora.capture.receivedAt");
type TimedRequest = Request & { [RECEIVED_AT]?: bigint };

/** Photo, scan and voice capture into draft rows (ADR-018). Never saves records itself. */
@Controller("api/v1/captures")
@UseGuards(TenantGuard, PermissionGuard)
export class CaptureController {
  private readonly logger = new Logger(CaptureController.name);

  constructor(@Inject(CaptureService) private readonly captures: CaptureService) {}

  @Get("status")
  @RequireAnyPermission(...CAN_CAPTURE)
  async status(@CurrentTenant() tenant: TenantContext) {
    return success(await this.captures.status(tenant), tenant.correlationId);
  }

  @Post()
  @HttpCode(200)
  @RequireAnyPermission(...CAN_CAPTURE)
  async capture(@CurrentTenant() tenant: TenantContext, @Body() body: unknown, @Req() request: TimedRequest, @Res() response: Response) {
    await this.answer(tenant, request, response, (options) => this.captures.capture(tenant, body, options));
  }

  /** A recording as raw bytes (ADR-119): `?target=…`, the recording's type in Content-Type, an optional `?note=`. */
  @Post("voice")
  @HttpCode(200)
  @RequireAnyPermission(...CAN_CAPTURE)
  async voice(@CurrentTenant() tenant: TenantContext, @Body() body: unknown, @Query("target") target: unknown, @Query("note") note: unknown, @Req() request: TimedRequest, @Res() response: Response) {
    await this.answer(tenant, request, response, (options) => this.captures.voice(tenant, body, { target, note, type: request.headers["content-type"] }, options));
  }

  /**
   * A plain JSON answer, or, when the phone asks for it, rows line by line as they are read (ADR-119). Anything
   * refused before the model is asked is an ordinary error answer; a failure after the stream began is its last line.
   */
  private async answer(tenant: TenantContext, request: TimedRequest, response: Response, read: (options: CaptureOptions) => Promise<CaptureResult>) {
    const receivedAt = request[RECEIVED_AT];
    if (!String(request.headers.accept ?? "").includes(CAPTURE_STREAM_TYPE)) {
      const result = await read({ ...(receivedAt === undefined ? {} : { receivedAt }) });
      response.status(200).json(success(result, tenant.correlationId));
      return;
    }
    let open = false;
    const line = (event: CaptureStreamEvent) => response.write(`${JSON.stringify(event)}\n`);
    try {
      const result = await read({
        ...(receivedAt === undefined ? {} : { receivedAt }),
        onStart: () => {
          open = true;
          response.status(200);
          response.setHeader("Content-Type", `${CAPTURE_STREAM_TYPE}; charset=utf-8`);
          response.setHeader("Cache-Control", "no-store");
          // Proxies on the way must pass each line on at once.
          response.setHeader("X-Accel-Buffering", "no");
          response.flushHeaders();
        },
        onRows: (rows) => line({ type: "rows", rows }),
      });
      if (!open) response.status(200).setHeader("Content-Type", `${CAPTURE_STREAM_TYPE}; charset=utf-8`);
      line({ type: "done", data: result });
      response.end();
    } catch (error) {
      if (!open) throw error;
      const known = error instanceof ApiError;
      if (!known) this.logger.warn(`Capture stream failed for tenant ${tenant.tenantId}: ${error instanceof Error ? error.name : "error"}`);
      line({ type: "error", error: known ? { code: error.code, message: error.message } : { code: "AI_FAILED", message: "The photo or voice note could not be read just now. Try again, or type the rows." } });
      response.end();
    }
  }
}
