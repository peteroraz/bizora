import { Inject, Injectable } from "@nestjs/common";
import { SUPPORT_REPORTS_PER_DAY, SUPPORT_SCREENSHOT_MAX_BYTES, supportReportSchema } from "@bizora/contracts";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { supportCases, supportNotes, supportReports } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { imageSize } from "../branding/logo-image.js";

/** The case title: the first line of what they wrote, cut at a word. */
function titleOf(message: string) {
  const first = message.split(/\r?\n/)[0]?.trim() ?? message;
  if (first.length <= 80) return first;
  const cut = first.slice(0, 80);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).trim()}…`;
}

/**
 * Reports from traders to Bukzora support (ADR-085). Each report opens a case in the Admin portal. A person sees
 * their own reports in this business, what happened to them, and Bukzora's replies; nothing else.
 */
@Injectable()
export class SupportService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  async report(tenant: TenantContext, raw: unknown, userAgent: string | undefined) {
    const input = supportReportSchema.parse(raw ?? {});
    let screenshot: { data: Buffer; type: string } | null = null;
    if (input.screenshot) {
      const data = Buffer.from(input.screenshot.dataBase64, "base64");
      const size = data.length <= SUPPORT_SCREENSHOT_MAX_BYTES ? imageSize(data) : null;
      if (!size || size.type !== input.screenshot.contentType) {
        throw new ApiError("VALIDATION_FAILED", "That picture could not be read. Try another one, or send the report without it.", 400, [{ field: "screenshot", message: "Not a picture." }]);
      }
      screenshot = { data, type: size.type };
    }
    return this.db.transaction(async (tx) => {
      const [sent] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(supportReports)
        .where(and(eq(supportReports.tenantId, tenant.tenantId), eq(supportReports.userId, tenant.userId), gt(supportReports.createdAt, sql`now() - interval '1 day'`)));
      if ((sent?.n ?? 0) >= SUPPORT_REPORTS_PER_DAY) {
        throw new ApiError("TOO_MANY_REPORTS", `You have sent ${SUPPORT_REPORTS_PER_DAY} reports today. Bukzora support has them; add to one of those instead, or try again tomorrow.`, 429);
      }
      const caseId = newId();
      await tx.insert(supportCases).values({ id: caseId, tenantId: tenant.tenantId, title: titleOf(input.message), source: "report" });
      const id = newId();
      await tx.insert(supportReports).values({
        id,
        tenantId: tenant.tenantId,
        caseId,
        membershipId: tenant.membershipId,
        userId: tenant.userId,
        branchId: tenant.membershipBranchId ?? tenant.branchId ?? null,
        kind: input.kind,
        message: input.message,
        page: input.page ?? null,
        appVersion: input.appVersion ?? null,
        userAgent: userAgent?.slice(0, 300) ?? null,
        online: input.online ?? null,
        waitingOffline: input.waitingOffline ?? null,
        supportCode: input.supportCode ?? null,
        screenshot: screenshot?.data ?? null,
        screenshotType: screenshot?.type ?? null,
        screenshotBytes: screenshot?.data.length ?? null,
      });
      return { report: { id, status: "open" as const } };
    });
  }

  /** This person's reports in this business, newest first, with Bukzora's replies. */
  async mine(tenant: TenantContext) {
    const rows = await this.db
      .select({ id: supportReports.id, caseId: supportReports.caseId, kind: supportReports.kind, message: supportReports.message, sentAt: supportReports.createdAt, status: supportCases.status, number: supportCases.number })
      .from(supportReports)
      .innerJoin(supportCases, eq(supportCases.id, supportReports.caseId))
      .where(and(eq(supportReports.tenantId, tenant.tenantId), eq(supportReports.userId, tenant.userId)))
      .orderBy(desc(supportReports.createdAt))
      .limit(20);
    const caseIds = [...new Set(rows.map((row) => row.caseId))];
    const replies =
      caseIds.length === 0
        ? []
        : await this.db
            .select({ caseId: supportNotes.caseId, body: supportNotes.body, at: supportNotes.createdAt })
            .from(supportNotes)
            .where(and(eq(supportNotes.tenantId, tenant.tenantId), inArray(supportNotes.caseId, caseIds), eq(supportNotes.toTrader, true)))
            .orderBy(asc(supportNotes.createdAt));
    return {
      items: rows.map((row) => ({
        id: row.id,
        reference: `C-${row.number}`,
        kind: row.kind,
        message: row.message,
        sentAt: row.sentAt.toISOString(),
        status: row.status,
        replies: replies.filter((reply) => reply.caseId === row.caseId).map((reply) => ({ body: reply.body, at: reply.at.toISOString() })),
      })),
    };
  }
}
