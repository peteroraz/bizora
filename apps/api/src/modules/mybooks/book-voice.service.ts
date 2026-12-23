import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { bookVoiceSchema, type AiCredits, type VoiceRecordReading } from "@bizora/contracts";
import { and, asc, eq } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import { meter } from "../../common/meter.js";
import { bookCategories, bookPeople, evidenceExtractions } from "../../db/schema.js";
import type { CaptureUsage } from "../capture/capture-model.js";
import { AiCreditsService } from "../credits/ai-credits.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn, SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { cleanVoiceRecord, VOICE_RECORD_READER, type VoiceRecordReader } from "./voice-record-reader.js";

const READ_TIMEOUT_MS = 30_000;

/**
 * A spoken My Books record (ADR-116): the recording is read once into fields the person checks, then forgotten. Only
 * the fields are kept, so the person's choices can be compared with what was read.
 */
@Injectable()
export class BookVoiceService {
  private readonly logger = new Logger(BookVoiceService.name);

  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(AiCreditsService) private readonly credits: AiCreditsService,
    @Optional() @Inject(VOICE_RECORD_READER) private readonly reader: VoiceRecordReader | null,
  ) {}

  async read(space: SpaceContext, raw: unknown): Promise<{ id: string; model: string; fields: VoiceRecordReading; credits: AiCredits }> {
    if (space.kind !== "book") throw spaceNotFound();
    if (space.status !== "active") throw new ApiError("BOOK_ARCHIVED", "This book is archived. Bring it back to add records.", 409);
    if (!this.reader) throw new ApiError("AI_UNAVAILABLE", "Voice records are not switched on. Type the record instead.", 503);
    const input = bookVoiceSchema.parse(raw ?? {});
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

    const ticket = await this.credits.start({ scope: "user", scopeId: space.userId, allowance: plan.limits.ai_credits_per_month, timeZone: space.timeZone });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    let used: CaptureUsage = { tokensIn: 0, tokensOut: 0 };
    let answer: unknown;
    try {
      answer = await this.reader.read({ mimeType: input.mimeType, data: input.data, today, currency: space.currency, categories, people }, controller.signal, (usage) => {
        used = usage;
      });
      meter({ activity: "ai_read", detail: "space_voice", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
    } catch (error) {
      meter({ activity: "ai_read", detail: "space_voice_failed", tokensIn: used.tokensIn, tokensOut: used.tokensOut, tenantId: null });
      // Neither the sound nor what was said is ever logged.
      this.logger.warn(`Voice read failed in space ${space.spaceId}: ${error instanceof Error ? error.name : "error"}`);
      // A recording Bukzora couldn't read costs the person nothing (ADR-120).
      await this.credits.finish(ticket, null).catch(() => undefined);
      throw new ApiError("AI_FAILED", "The recording could not be read just now. Try again, or type the record.", 502);
    } finally {
      clearTimeout(timer);
    }

    const credits = await this.credits.finish(ticket, used);
    const fields = cleanVoiceRecord(answer, { today, currency: space.currency, categoryIds: categories.map((category) => category.id) });
    const id = newId();
    await this.spaceDb.run(space.spaceId, (tx) =>
      tx.insert(evidenceExtractions).values({ id, spaceId: space.spaceId, evidenceId: null, target: "money_record_voice", model: this.reader?.name ?? "unknown", fields, tokensIn: used.tokensIn, tokensOut: used.tokensOut, createdByUserId: space.userId }),
    );
    await this.spaces.record(space, space.spaceId, "book.voice.read", "evidence_extraction", id);
    return { id, model: this.reader.name, fields, credits };
  }
}
