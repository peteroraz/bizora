import { Inject, Injectable } from "@nestjs/common";
import { ZORA_KEEP_DAYS, ZORA_QUESTIONS_PER_DAY, zoraFeedbackSchema, zoraQuestionSchema } from "@bizora/contracts";
import { and, desc, eq, gt, gte, isNotNull, lt, or, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { organizations, zoraQuestions } from "../../db/schema.js";
import { DB } from "../../tokens.js";

/**
 * Questions asked of Zora (ADR-096). Basic Zora answers in the app from the help articles; the app records each
 * question with the article it answered with and how sure it was, and later whether it helped. A person can only
 * mark their own questions. Bukzora staff see them in the Admin portal to find what help is missing.
 */
@Injectable()
export class ZoraService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  async record(tenant: TenantContext, raw: unknown) {
    const input = zoraQuestionSchema.parse(raw ?? {});
    const [asked] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(zoraQuestions)
      .where(and(eq(zoraQuestions.tenantId, tenant.tenantId), eq(zoraQuestions.userId, tenant.userId), gt(zoraQuestions.createdAt, sql`now() - interval '1 day'`)));
    // Past the day's limit the answer still shows in the app; the question is just not kept.
    if ((asked?.n ?? 0) >= ZORA_QUESTIONS_PER_DAY) return { id: null };
    const id = newId();
    await this.db.insert(zoraQuestions).values({
      id,
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      role: tenant.role ?? null,
      question: input.question,
      articleId: input.articleId,
      confidence: input.confidence,
      page: input.page ?? null,
    });
    // Questions are kept 180 days, then go.
    await this.db.delete(zoraQuestions).where(and(eq(zoraQuestions.tenantId, tenant.tenantId), lt(zoraQuestions.createdAt, sql`now() - make_interval(days => ${ZORA_KEEP_DAYS})`)));
    return { id };
  }

  async feedback(tenant: TenantContext, id: string, raw: unknown) {
    const { helpful } = zoraFeedbackSchema.parse(raw ?? {});
    const updated = await this.db
      .update(zoraQuestions)
      .set({ helpful })
      .where(and(eq(zoraQuestions.id, id), eq(zoraQuestions.tenantId, tenant.tenantId), eq(zoraQuestions.userId, tenant.userId)))
      .returning({ id: zoraQuestions.id });
    if (updated.length === 0) throw new ApiError("NOT_FOUND", "That question was not found.", 404);
    return { id, helpful };
  }

  /** For Bukzora staff: what was asked in the last days, and what Zora could not answer or did not help with. */
  async report(days: number) {
    const since = sql`now() - make_interval(days => ${days})`;
    const [totals] = await this.db
      .select({
        asked: sql<number>`count(*)::int`,
        sure: sql<number>`count(*) filter (where ${zoraQuestions.confidence} = 'sure')::int`,
        likely: sql<number>`count(*) filter (where ${zoraQuestions.confidence} = 'likely')::int`,
        unsure: sql<number>`count(*) filter (where ${zoraQuestions.confidence} in ('unsure', 'none'))::int`,
        helped: sql<number>`count(*) filter (where ${zoraQuestions.helpful} = true)::int`,
        didNotHelp: sql<number>`count(*) filter (where ${zoraQuestions.helpful} = false)::int`,
        businesses: sql<number>`count(distinct ${zoraQuestions.tenantId})::int`,
      })
      .from(zoraQuestions)
      .where(gte(zoraQuestions.createdAt, since));
    const articles = await this.db
      .select({
        articleId: zoraQuestions.articleId,
        asked: sql<number>`count(*)::int`,
        didNotHelp: sql<number>`count(*) filter (where ${zoraQuestions.helpful} = false)::int`,
      })
      .from(zoraQuestions)
      .where(and(gte(zoraQuestions.createdAt, since), isNotNull(zoraQuestions.articleId)))
      .groupBy(zoraQuestions.articleId)
      .orderBy(desc(sql`count(*)`))
      .limit(50);
    const missed = await this.db
      .select({
        id: zoraQuestions.id,
        question: zoraQuestions.question,
        articleId: zoraQuestions.articleId,
        confidence: zoraQuestions.confidence,
        helpful: zoraQuestions.helpful,
        role: zoraQuestions.role,
        page: zoraQuestions.page,
        business: organizations.name,
        askedAt: zoraQuestions.createdAt,
      })
      .from(zoraQuestions)
      .leftJoin(organizations, eq(organizations.id, zoraQuestions.tenantId))
      .where(and(gte(zoraQuestions.createdAt, since), or(sql`${zoraQuestions.confidence} in ('unsure', 'none')`, eq(zoraQuestions.helpful, false))))
      .orderBy(desc(zoraQuestions.createdAt))
      .limit(200);
    return {
      days,
      totals: totals ?? { asked: 0, sure: 0, likely: 0, unsure: 0, helped: 0, didNotHelp: 0, businesses: 0 },
      articles,
      missed: missed.map((row) => ({ ...row, askedAt: row.askedAt.toISOString() })),
    };
  }
}
