import { Inject, Injectable } from "@nestjs/common";
import { COST_PERIODS, COST_RATE_KEYS, type CostActivityLine, type CostBucket, type CostBusinessLine, type CostPeriod } from "@bizora/contracts";
import { sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/database.js";
import { ApiError } from "../../common/errors.js";
import { DB } from "../../tokens.js";
import { costDay, nanosToMicros } from "./cost-math.js";
import { NO_TENANT } from "./meter.service.js";

/** AI reads for people's books (ADR-116, ADR-124): no business, so measured under Bukzora's own row, with these details. */
const MY_BOOKS_READ = sql.raw(`(u.tenant_id = '${NO_TENANT}' AND u.activity = 'ai_read' AND u.detail IN ('space_receipt', 'space_receipt_failed', 'space_voice', 'space_voice_failed'))`);

const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];
const big = (value: unknown) => BigInt(String(value ?? "0").split(".")[0] || "0");

/** How many of a period are shown, ending with the chosen one. */
const BUCKETS: Record<CostPeriod, number> = { day: 30, week: 12, month: 12, year: 3 };

type Day = string;
const toDate = (day: Day) => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: Day, days: number) => toDay(new Date(toDate(day).getTime() + days * 86_400_000));
const daysInMonth = (day: Day) => {
  const date = toDate(day);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
};

/** The day, week (Monday to Sunday), month or year that holds a day. */
export function periodOf(period: CostPeriod, day: Day): { start: Day; end: Day } {
  const date = toDate(day);
  if (period === "day") return { start: day, end: day };
  if (period === "week") {
    const back = (date.getUTCDay() + 6) % 7;
    const start = addDays(day, -back);
    return { start, end: addDays(start, 6) };
  }
  if (period === "month") {
    const start = toDay(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)));
    return { start, end: toDay(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))) };
  }
  return { start: `${date.getUTCFullYear()}-01-01`, end: `${date.getUTCFullYear()}-12-31` };
}

/** The chosen period and the ones before it, oldest first. */
export function bucketsEnding(period: CostPeriod, day: Day) {
  const list: { start: Day; end: Day }[] = [];
  let current = periodOf(period, day);
  for (let index = 0; index < BUCKETS[period]; index += 1) {
    list.unshift(current);
    current = periodOf(period, addDays(current.start, -1));
  }
  return list;
}

type Fixed = { id: string; name: string; provider: "google" | "other"; monthly_micros: string; starts_on: string; ends_on: string | null; note: string | null };

/**
 * What running Bukzora cost (ADR-093), for Bukzora staff. For each day:
 * - Google: its own bill where it was brought in; else the Google fixed costs entered by staff plus measured activity;
 * - other services: the fixed monthly costs entered by staff, a day's share of each month;
 * - measured: each business's activity at the rates of that day.
 * What is not measured (servers kept awake, the database's base price, GitHub…) is shared between businesses in
 * proportion to what each was measured to use, so the businesses add up to the whole.
 */
@Injectable()
export class CostReportService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  parse(rawPeriod: unknown, rawEnding: unknown) {
    const period = (COST_PERIODS as readonly string[]).includes(String(rawPeriod)) ? (rawPeriod as CostPeriod) : "month";
    const ending = typeof rawEnding === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawEnding) && !Number.isNaN(toDate(rawEnding).getTime()) ? rawEnding : costDay(new Date());
    return { period, ending };
  }

  async overview(rawPeriod: unknown, rawEnding: unknown) {
    const { period, ending } = this.parse(rawPeriod, rawEnding);
    const buckets = bucketsEnding(period, ending);
    const first = buckets[0] as { start: Day };
    const chosen = buckets[buckets.length - 1] as { start: Day; end: Day };
    const daily = await this.daily(first.start, chosen.end);
    const series: CostBucket[] = buckets.map((bucket) => this.sum(daily, bucket.start, bucket.end));
    const now = series[series.length - 1] as CostBucket;

    const [activities, businesses, google, fixed] = await Promise.all([
      this.activities(chosen.start, chosen.end, null),
      this.businesses(chosen.start, chosen.end, BigInt(now.totalMicros) - BigInt(now.measuredMicros)),
      this.googleServices(chosen.start, chosen.end),
      this.fixedIn(chosen.start, chosen.end, daily),
    ]);
    return {
      period,
      ending,
      start: chosen.start,
      end: chosen.end,
      totals: { ...now, sharedMicros: maxZero(BigInt(now.totalMicros) - BigInt(now.measuredMicros)).toString() },
      series,
      google,
      fixed,
      activities,
      businesses,
    };
  }

  /** One business: its activity, and its share of what is not measured, for the period and the ones before it. */
  async business(tenantId: string, rawPeriod: unknown, rawEnding: unknown) {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new ApiError("NOT_FOUND", "That business was not found.", 404);
    const { period, ending } = this.parse(rawPeriod, rawEnding);
    const buckets = bucketsEnding(period, ending);
    const first = buckets[0] as { start: Day };
    const chosen = buckets[buckets.length - 1] as { start: Day; end: Day };
    const [named] = rowsOf<{ name: string }>(await this.db.execute(sql`SELECT name FROM organizations WHERE id = ${tenantId}::uuid`));
    if (!named && tenantId !== NO_TENANT) throw new ApiError("NOT_FOUND", "That business was not found.", 404);
    const daily = await this.daily(first.start, chosen.end);
    const mine = new Map(
      rowsOf<{ day: string; nanos: string }>(
        await this.db.execute(sql`SELECT day::text AS day, sum(cost_nanos)::text AS nanos FROM cost_usage_daily WHERE tenant_id = ${tenantId}::uuid AND day BETWEEN ${first.start}::date AND ${chosen.end}::date GROUP BY day`),
      ).map((row) => [row.day, big(row.nanos)]),
    );
    // Each day's share: what the business was measured to use, of everything measured that day, times what was not measured.
    const series = buckets.map((bucket) => {
      let measured = 0n;
      let shared = 0n;
      for (let day = bucket.start; day <= bucket.end; day = addDays(day, 1)) {
        const own = nanosToMicros(mine.get(day) ?? 0n);
        const all = daily.get(day);
        measured += own;
        if (all && all.measured > 0n) shared += (maxZero(all.google + all.other - all.measured) * own) / all.measured;
      }
      return { start: bucket.start, end: bucket.end, measuredMicros: measured.toString(), sharedMicros: shared.toString(), totalMicros: (measured + shared).toString() };
    });
    return { tenantId, name: named?.name ?? "Bukzora itself", period, ending, start: chosen.start, end: chosen.end, totals: series[series.length - 1], series, activities: await this.activities(chosen.start, chosen.end, tenantId) };
  }

  /** Per day: Google (bill, or estimate), other services, and measured, all in micros. */
  private async daily(from: Day, to: Day) {
    const measured = new Map(
      rowsOf<{ day: string; nanos: string }>(
        await this.db.execute(sql`SELECT day::text AS day, sum(cost_nanos)::text AS nanos FROM cost_usage_daily WHERE day BETWEEN ${from}::date AND ${to}::date GROUP BY day`),
      ).map((row) => [row.day, nanosToMicros(big(row.nanos))]),
    );
    const bill = new Map(
      rowsOf<{ day: string; micros: string }>(
        await this.db.execute(sql`SELECT day::text AS day, sum(cost_micros + credits_micros)::text AS micros FROM cost_google_daily WHERE currency = 'USD' AND day BETWEEN ${from}::date AND ${to}::date GROUP BY day`),
      ).map((row) => [row.day, big(row.micros)]),
    );
    const fixed = await this.fixedList();
    const days = new Map<Day, { google: bigint; billed: boolean; other: bigint; measured: bigint }>();
    for (let day = from; day <= to; day = addDays(day, 1)) {
      let googleFixed = 0n;
      let other = 0n;
      for (const item of fixed) {
        if (item.starts_on > day || (item.ends_on && item.ends_on < day)) continue;
        const share = BigInt(item.monthly_micros) / BigInt(daysInMonth(day));
        if (item.provider === "google") googleFixed += share;
        else other += share;
      }
      const own = measured.get(day) ?? 0n;
      const billed = bill.has(day);
      days.set(day, { google: billed ? (bill.get(day) as bigint) : googleFixed + own, billed, other, measured: own });
    }
    return days;
  }

  private sum(daily: Map<Day, { google: bigint; billed: boolean; other: bigint; measured: bigint }>, start: Day, end: Day): CostBucket {
    let google = 0n;
    let other = 0n;
    let measured = 0n;
    let billedDays = 0;
    for (let day = start; day <= end; day = addDays(day, 1)) {
      const row = daily.get(day);
      if (!row) continue;
      google += row.google;
      other += row.other;
      measured += row.measured;
      if (row.billed) billedDays += 1;
    }
    return { start, end, googleMicros: billedDays > 0 ? google.toString() : null, otherMicros: other.toString(), measuredMicros: measured.toString(), totalMicros: (google + other).toString() };
  }

  private async activities(from: Day, to: Day, tenantId: string | null): Promise<CostActivityLine[]> {
    const rows = rowsOf<Record<string, string>>(
      await this.db.execute(sql`
        SELECT activity, detail, sum(count)::text AS count, sum(tokens_in)::text AS tokens_in, sum(tokens_out)::text AS tokens_out,
          sum(server_ms)::text AS server_ms,
          (CASE WHEN activity = 'storage' THEN max(bytes) ELSE sum(bytes) END)::text AS bytes, sum(cost_nanos)::text AS nanos
        FROM cost_usage_daily
        WHERE day BETWEEN ${from}::date AND ${to}::date ${tenantId ? sql`AND tenant_id = ${tenantId}::uuid` : sql``}
        GROUP BY activity, detail
        ORDER BY sum(cost_nanos) DESC, activity, detail`),
    );
    return rows.map((row) => ({
      activity: row.activity as CostActivityLine["activity"],
      detail: row.detail ?? "",
      count: row.count ?? "0",
      tokensIn: row.tokens_in ?? "0",
      tokensOut: row.tokens_out ?? "0",
      serverMs: row.server_ms ?? "0",
      bytes: row.bytes ?? "0",
      costMicros: nanosToMicros(big(row.nanos)).toString(),
    }));
  }

  /**
   * My Books has no business, so its AI reads would land in Bukzora's own row. They get a row of their own (ADR-124);
   * the cost per person is on Pilot measures › My Books.
   */
  private async businesses(from: Day, to: Day, shared: bigint): Promise<CostBusinessLine[]> {
    const rows = rowsOf<Record<string, string | null>>(
      await this.db.execute(sql`
        SELECT (CASE WHEN ${MY_BOOKS_READ} THEN 'my_books' ELSE u.tenant_id::text END) AS tenant_id, o.name,
          coalesce(sum(u.count) FILTER (WHERE u.activity = 'ai_read'), 0)::text AS ai_reads,
          coalesce(sum(u.count) FILTER (WHERE u.activity = 'request'), 0)::text AS requests,
          coalesce(sum(u.count) FILTER (WHERE u.activity = 'email'), 0)::text AS emails,
          coalesce(max(u.bytes) FILTER (WHERE u.activity = 'storage'), 0)::text AS stored,
          sum(u.cost_nanos)::text AS nanos
        FROM cost_usage_daily u
        LEFT JOIN organizations o ON o.id = u.tenant_id
        WHERE u.day BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1, o.name`),
    );
    const total = rows.reduce((sum, row) => sum + nanosToMicros(big(row.nanos)), 0n);
    const lines = rows.map((row) => {
      const measured = nanosToMicros(big(row.nanos));
      const share = total > 0n ? (maxZero(shared) * measured) / total : 0n;
      return {
        tenantId: row.tenant_id === NO_TENANT || row.tenant_id === "my_books" ? null : (row.tenant_id as string),
        kind: row.tenant_id === NO_TENANT ? ("bukzora" as const) : row.tenant_id === "my_books" ? ("my_books" as const) : ("business" as const),
        name: row.tenant_id === NO_TENANT ? "Bukzora itself (sign-in, admin, jobs)" : row.tenant_id === "my_books" ? "My Books (AI reads of people's receipts and voice)" : (row.name ?? "Removed business"),
        aiReads: row.ai_reads ?? "0",
        requests: row.requests ?? "0",
        emails: row.emails ?? "0",
        storedBytes: row.stored ?? "0",
        measuredMicros: measured.toString(),
        sharedMicros: share.toString(),
        totalMicros: (measured + share).toString(),
      };
    });
    return lines.sort((a, b) => (BigInt(b.totalMicros) > BigInt(a.totalMicros) ? 1 : BigInt(b.totalMicros) < BigInt(a.totalMicros) ? -1 : a.name.localeCompare(b.name))).slice(0, 500);
  }

  private async googleServices(from: Day, to: Day) {
    return rowsOf<{ service: string; currency: string; cost: string; credits: string }>(
      await this.db.execute(sql`
        SELECT service, currency, sum(cost_micros)::text AS cost, sum(credits_micros)::text AS credits
        FROM cost_google_daily WHERE day BETWEEN ${from}::date AND ${to}::date
        GROUP BY service, currency ORDER BY sum(cost_micros + credits_micros) DESC`),
    ).map((row) => ({ service: row.service, currency: row.currency.trim(), costMicros: row.cost, creditsMicros: row.credits, netMicros: (big(row.cost) + big(row.credits)).toString() }));
  }

  /** Each fixed cost's share of the period, and whether Google's bill replaced it on some days. */
  private async fixedIn(from: Day, to: Day, daily: Map<Day, { billed: boolean }>) {
    const list = await this.fixedList();
    return list
      .map((item) => {
        let micros = 0n;
        for (let day = from; day <= to; day = addDays(day, 1)) {
          if (item.starts_on > day || (item.ends_on && item.ends_on < day)) continue;
          if (item.provider === "google" && daily.get(day)?.billed) continue;
          micros += BigInt(item.monthly_micros) / BigInt(daysInMonth(day));
        }
        return { id: item.id, name: item.name, provider: item.provider, monthlyMicros: item.monthly_micros, inPeriodMicros: micros.toString() };
      })
      .filter((item) => item.inPeriodMicros !== "0");
  }

  async fixedList(): Promise<Fixed[]> {
    return rowsOf<Fixed>(
      await this.db.execute(sql`SELECT id::text AS id, name, provider, monthly_micros::text AS monthly_micros, starts_on::text AS starts_on, ends_on::text AS ends_on, note FROM cost_fixed ORDER BY provider, name`),
    );
  }

  async rates() {
    const rows = rowsOf<{ key: string; effective_from: string; usd: string; reason: string | null; created_at: string }>(
      await this.db.execute(sql`SELECT key, effective_from::text AS effective_from, usd::text AS usd, reason, created_at::text AS created_at FROM cost_rates ORDER BY key, effective_from DESC`),
    );
    const today = costDay(new Date());
    return COST_RATE_KEYS.map((key) => {
      const history = rows.filter((row) => row.key === key);
      const now = history.find((row) => row.effective_from <= today) ?? null;
      const next = [...history].reverse().find((row) => row.effective_from > today) ?? null;
      return {
        key,
        usd: now ? trimZeros(now.usd) : "0",
        since: now?.effective_from ?? null,
        next: next ? { usd: trimZeros(next.usd), from: next.effective_from } : null,
        history: history.map((row) => ({ usd: trimZeros(row.usd), from: row.effective_from, reason: row.reason })),
      };
    });
  }

  async lastBillImport() {
    const [row] = rowsOf<{ at: string | null; day: string | null }>(await this.db.execute(sql`SELECT max(imported_at)::text AS at, max(day)::text AS day FROM cost_google_daily`));
    return { importedAt: row?.at ?? null, lastDay: row?.day ?? null };
  }
}

const maxZero = (value: bigint) => (value > 0n ? value : 0n);
const trimZeros = (text: string) => (text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text);
