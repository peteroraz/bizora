import { Inject, Injectable } from "@nestjs/common";
import { SPACE_PLAN_LIMITS, USER_FEATURES, type MyBooksLimit, type UserFeature } from "@bizora/contracts";
import { and, asc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { spacePlans, usageDaily, userFeatures, userPlans } from "../../db/schema.js";
import { DB } from "../../tokens.js";

/** The day's counters (ADR-108). Each reads one plan number; the scope says whose day it is. */
const COUNTER_MESSAGES: Record<string, string> = {
  records_per_day: "You have added {limit} records today, the most your plan allows. You can add more tomorrow.",
  records_per_book_per_day: "This book has {limit} new records today, the most your plan allows. You can add more tomorrow.",
  receipt_scans_per_day: "You have read {limit} receipts today, the most your plan allows. You can still attach the receipt and type the details.",
  voice_records_per_day: "You have used {limit} voice records today, the most your plan allows. You can still type the record.",
  confirmation_links_per_month: "You have made {limit} confirmation links this month, the most your plan allows. You can make more next month.",
};

export type DailyCounter = keyof typeof COUNTER_MESSAGES;

/** Today in a time zone, as YYYY-MM-DD. */
export function dayIn(timeZone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Plans, pilot switches and daily limits for My Books and Cooperatives (ADR-108). Apart from business entitlements:
 * nothing here reads or changes a business's plan.
 */
@Injectable()
export class SpaceEntitlementsService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  /** The pilot switches for one person. Off unless staff turned them on. */
  async features(userId: string): Promise<Record<UserFeature, boolean>> {
    const rows = await this.db.select({ feature: userFeatures.feature, enabled: userFeatures.enabled }).from(userFeatures).where(eq(userFeatures.userId, userId));
    const on = new Map(rows.map((row) => [row.feature, row.enabled]));
    return Object.fromEntries(USER_FEATURES.map((feature) => [feature, on.get(feature) === true])) as Record<UserFeature, boolean>;
  }

  async assertFeature(userId: string, feature: UserFeature) {
    if (!(await this.features(userId))[feature]) {
      throw new ApiError("FEATURE_OFF", "This is not switched on for your account yet.", 403);
    }
  }

  /** A person's My Books plan: the one staff chose, or the default. With no plan at all, every number is 0. */
  async myBooksPlan(userId: string) {
    const [chosen] = await this.db
      .select({ code: spacePlans.code, name: spacePlans.name, kind: spacePlans.kind, limits: spacePlans.limits })
      .from(userPlans)
      .innerJoin(spacePlans, eq(spacePlans.code, userPlans.planCode))
      .where(and(eq(userPlans.userId, userId), eq(spacePlans.product, "my_books")))
      .limit(1);
    const [fallback] = chosen
      ? [chosen]
      : await this.db
          .select({ code: spacePlans.code, name: spacePlans.name, kind: spacePlans.kind, limits: spacePlans.limits })
          .from(spacePlans)
          .where(and(eq(spacePlans.product, "my_books"), eq(spacePlans.isDefault, true)))
          .limit(1);
    const limits = Object.fromEntries(SPACE_PLAN_LIMITS.my_books.map((key) => [key, Math.max(0, Number(fallback?.limits[key] ?? 0))])) as Record<MyBooksLimit, number>;
    return { code: fallback?.code ?? null, name: fallback?.name ?? null, kind: fallback?.kind ?? null, chosen: Boolean(chosen), limits };
  }

  /** The smallest group plan that fits this many members, or null when none does. */
  async groupPlanFor(members: number) {
    const bands = await this.db.select().from(spacePlans).where(and(eq(spacePlans.product, "cooperatives"), eq(spacePlans.retired, false))).orderBy(asc(spacePlans.code));
    const fitting = bands
      .map((plan) => ({ code: plan.code, name: plan.name, members: Number(plan.limits.members ?? 0) }))
      .filter((plan) => plan.members >= members)
      .sort((a, b) => a.members - b.members);
    return fitting[0] ?? null;
  }

  /**
   * Counts one more use of a daily limit, or refuses with PLAN_LIMIT (402) when the day's limit is reached. The day is
   * the person's or space's own (its time zone). The check and the count are one statement, so two phones can't both
   * take the last one.
   */
  async consumeDaily(input: { scope: "user" | "space"; scopeId: string; counter: DailyCounter; limit: number; timeZone: string; now?: Date; period?: "day" | "month" }) {
    // A monthly limit counts on the first day of the month.
    const day = input.period === "month" ? `${dayIn(input.timeZone, input.now).slice(0, 7)}-01` : dayIn(input.timeZone, input.now);
    const refuse = (used: number) =>
      new ApiError("PLAN_LIMIT", (COUNTER_MESSAGES[input.counter] ?? "You have reached today's limit.").replace("{limit}", String(input.limit)), 402, [
        { field: input.counter, message: `${used}/${input.limit}` },
      ]);
    if (input.limit <= 0) throw refuse(0);
    const counted = await this.db.execute(sql`
      INSERT INTO usage_daily (scope, scope_id, day, counter, count)
      VALUES (${input.scope}, ${input.scopeId}, ${day}, ${input.counter}, 1)
      ON CONFLICT (scope, scope_id, day, counter) DO UPDATE SET count = usage_daily.count + 1
      WHERE usage_daily.count < ${input.limit}
      RETURNING count`);
    const rows = (Array.isArray(counted) ? counted : (counted as { rows: unknown[] }).rows) as { count: number }[];
    if (rows.length === 0) throw refuse(input.limit);
    return { day, used: Number(rows[0]!.count), limit: input.limit };
  }

  /**
   * Gives back one use that was counted for work that then failed (a read the AI couldn't do, a record the book
   * refused), so a person never loses part of the day's limit to Bukzora's own trouble.
   */
  async giveBack(used: { scope: "user" | "space"; scopeId: string; counter: DailyCounter; day: string }) {
    await this.db.execute(sql`
      UPDATE usage_daily SET count = count - 1
      WHERE scope = ${used.scope} AND scope_id = ${used.scopeId} AND day = ${used.day} AND counter = ${used.counter} AND count > 0`);
  }

  async usedToday(scope: "user" | "space", scopeId: string, counter: DailyCounter, timeZone: string, now?: Date) {
    const [row] = await this.db
      .select({ count: usageDaily.count })
      .from(usageDaily)
      .where(and(eq(usageDaily.scope, scope), eq(usageDaily.scopeId, scopeId), eq(usageDaily.day, dayIn(timeZone, now)), eq(usageDaily.counter, counter)))
      .limit(1);
    return row?.count ?? 0;
  }
}
