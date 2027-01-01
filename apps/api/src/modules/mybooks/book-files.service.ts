import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { DOCX_TYPE, readsAsRecords, XLSX_TYPE, type AiCredits, type VoiceRecordReading } from "@bizora/contracts";
import { and, asc, eq } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import { meter } from "../../common/meter.js";
import { bookCategories, bookPeople, evidenceExtractions } from "../../db/schema.js";
import type { CaptureUsage } from "../capture/capture-model.js";
import { AiCreditsService } from "../credits/ai-credits.service.js";
import { EvidenceService } from "../evidence/evidence.service.js";
import { fileText, FileTextError } from "../evidence/file-text.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn, SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { cleanRecordsFile, RECORDS_FILE_READER, type RecordsFileReader, type RecordsFileRequest } from "./records-file-reader.js";

const READ_TIMEOUT_MS = 90_000;

export type FileRecordsReading = { records: { id: string; fields: VoiceRecordReading }[]; more: boolean; model: string; credits: AiCredits };

/**
 * A voice note, Word, Excel or CSV file read into the records it describes (ADR-140). The file is already kept,
 * unchanged, as proof (ADR-109); each record found is a reading the person checks before saving, and each saved record
 * keeps the file. Nothing is saved here but the readings.
 */
@Injectable()
export class BookFilesService {
  private readonly logger = new Logger(BookFilesService.name);

  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(AiCreditsService) private readonly credits: AiCreditsService,
    @Inject(EvidenceService) private readonly evidence: EvidenceService,
    @Optional() @Inject(RECORDS_FILE_READER) private readonly reader: RecordsFileReader | null,
  ) {}

  async read(space: SpaceContext, evidenceId: string): Promise<FileRecordsReading> {
    if (space.kind !== "book") throw spaceNotFound();
    if (space.status !== "active") throw new ApiError("BOOK_ARCHIVED", "This book is archived. Bring it back to add records.", 409);
    if (!this.reader) throw new ApiError("AI_UNAVAILABLE", "Reading files is not switched on. Type the records instead.", 503);
    const file = await this.evidence.file(space, evidenceId);
    if (!readsAsRecords(file.contentType)) throw new ApiError("VALIDATION_FAILED", "This file is read as one receipt, not as a list of records.", 400);

    const plan = await this.entitlements.myBooksPlan(space.userId);
    const today = dayIn(space.timeZone);
    const { categories, people } = await this.spaceDb.run(space.spaceId, async (tx) => ({
      categories: await tx
        .select({ id: bookCategories.id, name: bookCategories.name })
        .from(bookCategories)
        .where(and(eq(bookCategories.spaceId, space.spaceId), eq(bookCategories.archived, false)))
        .orderBy(asc(bookCategories.position)),
      people: (await tx.select({ name: bookPeople.name }).from(bookPeople).where(eq(bookPeople.spaceId, space.spaceId)).orderBy(asc(bookPeople.name)).limit(100)).map((person) => person.name),
    }));

    let source: RecordsFileRequest;
    const context = { today, currency: space.currency, categories, people };
    if (file.contentType.startsWith("audio/")) source = { kind: "audio", mimeType: file.contentType, data: file.bytes.toString("base64"), ...context };
    else {
      let text: { text: string; cut: boolean };
      try {
        text = fileText(file.bytes, file.contentType);
      } catch (error) {
        if (error instanceof FileTextError) throw new ApiError("UNSUPPORTED_FILE", "This file couldn't be opened. Save it again, or as a PDF, and upload it.", 415);
        throw error;
      }
      if (!text.text) throw new ApiError("VALIDATION_FAILED", "This file has no words to read. Type the records instead.", 400);
      const fileKind = file.contentType === XLSX_TYPE ? "spreadsheet" : file.contentType === DOCX_TYPE ? "document" : "csv";
      source = { kind: "text", fileKind, text: text.text, cut: text.cut, ...context };
    }

    const ticket = await this.credits.start({ scope: "user", scopeId: space.userId, allowance: plan.limits.ai_credits_per_month, timeZone: space.timeZone });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    let used: CaptureUsage = { tokensIn: 0, tokensOut: 0 };
    let answer: unknown;
    try {
      answer = await this.reader.read(source, controller.signal, (usage) => {
        used = usage;
      });
      meter({ activity: "ai_read", detail: "space_file", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
    } catch (error) {
      meter({ activity: "ai_read", detail: "space_file_failed", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
      // Neither the file nor what it says is ever logged.
      this.logger.warn(`File read failed in space ${space.spaceId}: ${error instanceof Error ? error.name : "error"}`);
      // A file Bukzora couldn't read costs the person nothing (ADR-120).
      await this.credits.finish(ticket, null).catch(() => undefined);
      throw new ApiError("AI_FAILED", "The file could not be read just now. Try again, or type the records.", 502);
    } finally {
      clearTimeout(timer);
    }

    const credits = await this.credits.finish(ticket, used);
    const found = cleanRecordsFile(answer, { today, currency: space.currency, categoryIds: categories.map((category) => category.id) });
    const records = found.records.map((fields) => ({ id: newId(), fields }));
    if (records.length) {
      // One reading per record, so what the person keeps of each can be measured (ADR-124). Tokens go on the first.
      await this.spaceDb.run(space.spaceId, (tx) =>
        tx.insert(evidenceExtractions).values(
          records.map((record, part) => ({
            id: record.id,
            spaceId: space.spaceId,
            evidenceId,
            target: "money_records_file" as const,
            part,
            model: this.reader?.name ?? "unknown",
            fields: record.fields,
            tokensIn: part === 0 ? used.tokensIn : 0,
            tokensOut: part === 0 ? used.tokensOut : 0,
            createdByUserId: space.userId,
          })),
        ),
      );
    }
    await this.spaces.record(space, space.spaceId, "book.file.read", "evidence_file", evidenceId, { records: records.length, more: found.more });
    return { records, more: found.more, model: this.reader.name, credits };
  }
}
