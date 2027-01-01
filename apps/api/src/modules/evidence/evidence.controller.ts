import { Controller, Get, Headers, Inject, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from "@nestjs/common";
import { evidenceExtension, success } from "@bizora/contracts";
import type { Request, Response } from "express";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { EvidenceService } from "./evidence.service.js";

/** Evidence files in a book or group, and reading receipts (ADR-109). */
@Controller("api/v1/spaces/:spaceId/evidence")
@UseGuards(SpaceGuard)
export class EvidenceController {
  constructor(@Inject(EvidenceService) private readonly evidence: EvidenceService) {}

  /** The file itself is the body (any content type; its real kind is read from its bytes). Its name goes in X-File-Name. */
  @Post()
  @RequireSpacePermission("space.evidence.add")
  async upload(@CurrentSpace() space: SpaceContext, @Req() req: Request, @Headers("x-file-name") fileName?: string) {
    let name: string | undefined;
    try {
      name = fileName ? decodeURIComponent(fileName) : undefined;
    } catch {
      name = undefined;
    }
    return success(await this.evidence.upload(space, req.body, name), space.correlationId);
  }

  /** The original file, unchanged. Never cached by shared caches, never run as a page. */
  @Get(":evidenceId")
  @RequireSpacePermission("space.evidence.read")
  async file(@CurrentSpace() space: SpaceContext, @Param("evidenceId", new ParseUUIDPipe()) evidenceId: string, @Res() res: Response) {
    const file = await this.evidence.file(space, evidenceId);
    const extension = evidenceExtension(file.contentType);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Length", String(file.bytes.length));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    // Photos, PDFs and voice notes open in the browser; Word, Excel and CSV files download (ADR-140).
    const opens = file.contentType.startsWith("image/") || file.contentType.startsWith("audio/") || file.contentType === "application/pdf";
    res.setHeader("Content-Disposition", `${opens ? "inline" : "attachment"}; filename="proof-${evidenceId.slice(0, 8)}.${extension}"`);
    res.end(file.bytes);
  }

  @Post(":evidenceId/read")
  @RequireSpacePermission("space.evidence.add")
  async read(@CurrentSpace() space: SpaceContext, @Param("evidenceId", new ParseUUIDPipe()) evidenceId: string) {
    return success({ reading: await this.evidence.readReceipt(space, evidenceId) }, space.correlationId);
  }
}
