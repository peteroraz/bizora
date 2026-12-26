import { Inject, Injectable } from "@nestjs/common";
import { pilotFeedbackSchema, type PilotFeedbackAnswer } from "@bizora/contracts";
import { and, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { pilotFeedback, userFeatures } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";

const DAY_MS = 86_400_000;
type Row = Record<string, unknown>;
const rowsOf = (result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];

/**
 * The pilot's short question in My Books (ADR-129, plan 6.2): "How is My Books going?" after 2 weeks and after 4
 * weeks, counted from the person's first book (as the pilot measures count weeks). Asked once each; Not now counts as
 * an answer, so nobody is asked twice. Only the latest week due is asked: someone back after a month gets week 4.
 */
@Injectable()
export class PilotFeedbackService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  /** The week to ask about now, or null. */
  async due(userId: string, now = new Date()): Promise<{ week: 2 | 4 } | null> {
    const [feature] = await this.db
      .select({ enabled: userFeatures.enabled })
      .from(userFeatures)
      .where(and(eq(userFeatures.userId, userId), eq(userFeatures.feature, "my_books")))
      .limit(1);
    if (!feature?.enabled) return null;
    const week = await this.weekReached(userId, now);
    if (week === null) return null;
    const answered = await this.db
      .select({ week: pilotFeedback.week })
      .from(pilotFeedback)
      .where(and(eq(pilotFeedback.userId, userId), eq(pilotFeedback.product, "my_books"), eq(pilotFeedback.week, week)))
      .limit(1);
    return answered.length ? null : { week };
  }

  /** Saves an answer. The same week answered again keeps the first answer. */
  async answer(userId: string, raw: unknown, now = new Date()) {
    const input = pilotFeedbackSchema.parse(raw ?? {});
    const reached = await this.weekReached(userId, now);
    if (reached === null || reached < input.week) throw new ApiError("NOT_DUE", "This question isn't open yet.", 409);
    const comment = input.answer !== "skipped" && input.comment ? plainText(input.comment, 500) || null : null;
    await this.db
      .insert(pilotFeedback)
      .values({ id: newId(), userId, product: "my_books", week: input.week, answer: input.answer as PilotFeedbackAnswer, comment })
      .onConflictDoNothing();
    return { saved: true };
  }

  /** Week 4 from 28 days after the first book, week 2 from 14 days; null before. */
  private async weekReached(userId: string, now: Date): Promise<2 | 4 | null> {
    const [first] = rowsOf(
      await this.db.execute(sql`
        SELECT min(s.created_at) AS at FROM spaces s JOIN space_members m ON m.space_id = s.id
        WHERE m.user_id = ${userId} AND s.kind = 'book'`),
    );
    if (!first?.at) return null;
    const days = Math.floor((now.getTime() - new Date(first.at as string | Date).getTime()) / DAY_MS);
    return days >= 28 ? 4 : days >= 14 ? 2 : null;
  }
}
