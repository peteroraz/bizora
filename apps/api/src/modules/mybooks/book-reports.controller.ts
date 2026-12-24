import { Controller, Get, Inject, Logger, Query, Res, UseGuards } from "@nestjs/common";
import { ConfirmItsYou } from "../screen-lock/confirm-its-you.js";
import { success } from "@bizora/contracts";
import type { Response } from "express";
import { CurrentSpace, RequireSpacePermission, type SpaceContext } from "../spaces/space-context.js";
import { SpaceGuard } from "../spaces/space.guard.js";
import { BookReportsService } from "./book-reports.service.js";

/** A download's name, safe in a header, with the full name for browsers that read it (RFC 6266). */
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** My Books reports and downloads (ADR-123). */
@Controller("api/v1/books/:spaceId")
@UseGuards(SpaceGuard)
export class BookReportsController {
  private readonly logger = new Logger(BookReportsController.name);

  constructor(@Inject(BookReportsService) private readonly reports: BookReportsService) {}

  @Get("report")
  @RequireSpacePermission("book.read")
  async report(@CurrentSpace() space: SpaceContext, @Query() query: Record<string, string>) {
    return success(await this.reports.report(space, query), space.correlationId);
  }

  @Get("statement")

  @ConfirmItsYou("download")
  @RequireSpacePermission("book.export")
  async statement(@CurrentSpace() space: SpaceContext, @Query() query: Record<string, string>) {
    return success(await this.reports.statement(space, query), space.correlationId);
  }

  @Get("export.csv")

  @ConfirmItsYou("download")
  @RequireSpacePermission("book.export")
  async csv(@CurrentSpace() space: SpaceContext, @Query() query: Record<string, string>, @Res() res: Response) {
    const file = await this.reports.csv(space, query);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", attachment(file.name));
    res.setHeader("Cache-Control", "no-store");
    res.send(file.body);
  }

  @Get("receipts.zip")

  @ConfirmItsYou("download")
  @RequireSpacePermission("book.export")
  async receipts(@CurrentSpace() space: SpaceContext, @Query() query: Record<string, string>, @Res() res: Response) {
    try {
      await this.reports.receiptsZip(
        space,
        query,
        (chunk) => res.write(chunk),
        (name) => {
          res.status(200);
          res.setHeader("Content-Type", "application/zip");
          res.setHeader("Content-Disposition", attachment(name));
          res.setHeader("Cache-Control", "no-store");
        },
      );
      res.end();
    } catch (error) {
      // Refused before anything was sent: an ordinary error answer. Failed half way: the download is cut off.
      if (!res.headersSent) throw error;
      this.logger.error(`Receipts download for space ${space.spaceId} stopped: ${error instanceof Error ? error.message : "error"}`);
      res.destroy();
    }
  }
}
