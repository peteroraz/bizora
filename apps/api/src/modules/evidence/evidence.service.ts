import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { EVIDENCE_MAX_BYTES, readsAsRecords, type AiCredits, type ReceiptReading } from "@bizora/contracts";
import { and, count, eq, isNull } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { meter } from "../../common/meter.js";
import { newId } from "../../common/ids.js";
import { evidenceExtractions, evidenceFiles, evidenceLinks } from "../../db/schema.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn, SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { SpacesService } from "../spaces/spaces.service.js";
import type { CaptureUsage } from "../capture/capture-model.js";
import { AiCreditsService } from "../credits/ai-credits.service.js";
import { cleanReceipt, plainText } from "./clean-receipt.js";
import { EVIDENCE_STORE, isOldOfficeFile, sniffEvidenceType, type EvidenceStore } from "./evidence-store.js";
import { RECEIPT_READER, type ReceiptReader } from "./receipt-reader.js";

const READ_TIMEOUT_MS = 60_000;

type EvidenceRow = typeof evidenceFiles.$inferSelect;

function view(row: EvidenceRow) {
  return { id: row.id, contentType: row.contentType, bytes: row.bytes, originalName: row.originalName, sha256: row.sha256, createdAt: row.createdAt.toISOString() };
}

/**
 * Evidence files and receipt reading (ADR-109). Originals go to the private bucket unchanged and are only ever read back
 * through here, after the space guard. A reading is a draft: a person checks it before anything is saved.
 */
@Injectable()
export class EvidenceService {
  private readonly logger = new Logger(EvidenceService.name);

  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(EVIDENCE_STORE) private readonly store: EvidenceStore | null,
    @Inject(RECEIPT_READER) private readonly reader: ReceiptReader | null,
    @Inject(AiCreditsService) private readonly credits: AiCreditsService,
  ) {}

  async upload(space: SpaceContext, body: unknown, fileName: string | undefined) {
    if (!this.store) throw new ApiError("EVIDENCE_UNAVAILABLE", "Receipts can't be kept just now. Try again later.", 503);
    const bytes = Buffer.isBuffer(body) ? body : null;
    if (!bytes || bytes.length === 0) throw new ApiError("VALIDATION_FAILED", "Choose a photo, PDF, voice note, Word or Excel file.", 400);
    if (bytes.length > EVIDENCE_MAX_BYTES) throw new ApiError("PAYLOAD_TOO_LARGE", "This file is over 10 MB. Use a smaller photo or a screenshot.", 413);
    // ADR-140: photos, PDFs, voice notes, Word and Excel files, and CSV.
    const contentType = sniffEvidenceType(bytes, fileName);
    if (!contentType && isOldOfficeFile(bytes)) throw new ApiError("UNSUPPORTED_FILE", "This is an old Word or Excel file. Save it as .docx or .xlsx (or as a PDF) and upload it again.", 415);
    if (!contentType) throw new ApiError("UNSUPPORTED_FILE", "Upload a photo, PDF, voice note, Word or Excel file (or CSV).", 415);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const objectName = `space/${space.spaceId}/${sha256}`;
    const originalName = fileName ? plainText(fileName.replace(/[/\\]/g, " "), 200) || null : null;

    const found = await this.find(space, sha256);
    if (found) return { evidence: view(found.row), duplicate: true, usedOn: found.usedOn };

    // The file first, then its row: a row never points at a file that is not there.
    await this.store.put(objectName, bytes, contentType);
    const id = newId();
    await this.spaceDb.run(space.spaceId, (tx) =>
      tx
        .insert(evidenceFiles)
        .values({ id, spaceId: space.spaceId, sha256, contentType, bytes: bytes.length, originalName, objectName, uploadedByUserId: space.userId })
        .onConflictDoNothing({ target: [evidenceFiles.spaceId, evidenceFiles.sha256] }),
    );
    const saved = await this.find(space, sha256);
    if (!saved) throw new Error("Evidence row missing after insert");
    if (saved.row.id !== id) return { evidence: view(saved.row), duplicate: true, usedOn: saved.usedOn };
    await this.spaces.record(space, space.spaceId, "space.evidence.uploaded", "evidence_file", id, { contentType, bytes: bytes.length });
    return { evidence: view(saved.row), duplicate: false, usedOn: 0 };
  }

  async file(space: SpaceContext, evidenceId: string) {
    if (!this.store) throw new ApiError("EVIDENCE_UNAVAILABLE", "Receipts can't be opened just now. Try again later.", 503);
    const row = await this.row(space, evidenceId);
    const bytes = await this.store.get(row.objectName);
    if (!bytes) {
      this.logger.error(`Evidence ${row.id} has no file in the store`);
      throw new ApiError("EVIDENCE_UNAVAILABLE", "This receipt can't be opened just now. Try again later.", 503);
    }
    return { bytes, contentType: row.contentType, originalName: row.originalName };
  }

  /**
   * A receipt the sender chose to show on a confirmation link (ADR-117). Only the confirmation module calls this,
   * after finding the link by its token; it reads inside the link's own space.
   */
  async sharedFile(spaceId: string, evidenceId: string) {
    if (!this.store) throw new ApiError("EVIDENCE_UNAVAILABLE", "This receipt can't be opened just now.", 503);
    const [row] = await this.spaceDb.run(spaceId, (tx) =>
      tx.select().from(evidenceFiles).where(and(eq(evidenceFiles.id, evidenceId), eq(evidenceFiles.spaceId, spaceId), isNull(evidenceFiles.deletedAt))).limit(1),
    );
    const bytes = row ? await this.store.get(row.objectName) : null;
    if (!row || !bytes) throw new ApiError("NOT_FOUND", "This receipt can't be shown.", 404);
    return { bytes, contentType: row.contentType };
  }

  /** Reads a transfer receipt into fields to check, paid for from the person's AI credits (ADR-120). */
  async readReceipt(space: SpaceContext, evidenceId: string): Promise<{ id: string; model: string; fields: ReceiptReading; credits: AiCredits }> {
    if (!this.reader) throw new ApiError("AI_UNAVAILABLE", "Reading receipts is not switched on. Type the details instead.", 503);
    if (space.kind !== "book") {
      throw new ApiError("FEATURE_OFF", "Reading receipts in groups comes with group plans. Type the details instead.", 403);
    }
    const row = await this.row(space, evidenceId);
    // Voice notes and documents are read into records (ADR-140), not as one receipt.
    if (readsAsRecords(row.contentType)) throw new ApiError("VALIDATION_FAILED", "This file is read into records, not as a receipt.", 400);
    const plan = await this.entitlements.myBooksPlan(space.userId);
    const { bytes } = await this.file(space, evidenceId);
    const ticket = await this.credits.start({ scope: "user", scopeId: space.userId, allowance: plan.limits.ai_credits_per_month, timeZone: space.timeZone });
    const today = dayIn(space.timeZone);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    let used: CaptureUsage = { tokensIn: 0, tokensOut: 0 };
    let answer: unknown;
    try {
      answer = await this.reader.read({ mimeType: row.contentType, data: bytes.toString("base64"), today, currency: space.currency }, controller.signal, (usage) => {
        used = usage;
      });
      meter({ activity: "ai_read", detail: "space_receipt", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
    } catch (error) {
      meter({ activity: "ai_read", detail: "space_receipt_failed", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
      // Content is never logged, only that the call failed.
      this.logger.warn(`Receipt read failed in space ${space.spaceId}: ${error instanceof Error ? error.name : "error"}`);
      // A receipt Bukzora couldn't read costs the person nothing.
      await this.credits.finish(ticket, null).catch(() => undefined);
      throw new ApiError("AI_FAILED", "The receipt could not be read just now. Try again, or type the details.", 502);
    } finally {
      clearTimeout(timer);
    }

    const credits = await this.credits.finish(ticket, used);
    const fields = cleanReceipt(answer, { today, currency: space.currency });
    const id = newId();
    await this.spaceDb.run(space.spaceId, (tx) =>
      tx.insert(evidenceExtractions).values({
        id,
        spaceId: space.spaceId,
        evidenceId: row.id,
        target: "transfer_receipt",
        model: this.reader?.name ?? "unknown",
        fields,
        tokensIn: used.tokensIn,
        tokensOut: used.tokensOut,
        createdByUserId: space.userId,
      }),
    );
    await this.spaces.record(space, space.spaceId, "space.evidence.read", "evidence_extraction", id, { evidenceId: row.id });
    return { id, model: this.reader.name, fields, credits };
  }

  private async row(space: SpaceContext, evidenceId: string) {
    const [row] = await this.spaceDb.run(space.spaceId, (tx) =>
      tx.select().from(evidenceFiles).where(and(eq(evidenceFiles.id, evidenceId), eq(evidenceFiles.spaceId, space.spaceId), isNull(evidenceFiles.deletedAt))).limit(1),
    );
    if (!row) throw new ApiError("NOT_FOUND", "That receipt was not found here.", 404);
    return row;
  }

  private async find(space: SpaceContext, sha256: string) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [row] = await tx.select().from(evidenceFiles).where(and(eq(evidenceFiles.spaceId, space.spaceId), eq(evidenceFiles.sha256, sha256), isNull(evidenceFiles.deletedAt))).limit(1);
      if (!row) return null;
      const [links] = await tx.select({ n: count() }).from(evidenceLinks).where(eq(evidenceLinks.evidenceId, row.id));
      return { row, usedOn: Number(links?.n ?? 0) };
    });
  }
}
