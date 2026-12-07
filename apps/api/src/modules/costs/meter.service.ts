import { Inject, Injectable, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import type { CostRateKey } from "@bizora/contracts";
import { sql } from "drizzle-orm";
import type { Logger } from "pino";
import { setMeterSink, type MeteredUsage } from "../../common/meter.js";
import type { AppDatabase } from "../../db/database.js";
import { DB, LOGGER } from "../../tokens.js";
import { costDay, costNanos, ratesPerUnit, type Measured, type Rates } from "./cost-math.js";

/** Activity without a business: sign-in pages, the admin portal, jobs. */
export const NO_TENANT = "00000000-0000-0000-0000-000000000000";
/** How often measured activity is written, and the most kept waiting if the database is away. */
const FLUSH_MS = 30_000;
const MAX_WAITING = 20_000;

type Key = string;

/**
 * Adds up what each business uses (ADR-093) in memory, and writes it to `cost_usage_daily` every 30 seconds and when
 * the server stops, priced at the rates in force on each day. Each server instance keeps its own sums; the database
 * adds them together. A failed write keeps the sums for the next one, up to a limit, so a short database outage loses
 * nothing, and a long one loses measurements, never business records.
 */
@Injectable()
export class MeterService implements OnModuleInit, OnApplicationShutdown {
  private waiting = new Map<Key, Measured & { day: string; tenantId: string }>();
  private timer: NodeJS.Timeout | null = null;
  private rates = new Map<string, { rates: Rates; at: number }>();

  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit() {
    setMeterSink((usage) => this.add(usage));
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    setMeterSink(null);
    await this.flush();
  }

  add(usage: MeteredUsage) {
    const day = costDay(usage.at);
    const tenantId = usage.tenantId ?? NO_TENANT;
    const detail = usage.detail.slice(0, 40);
    const key = `${day}|${tenantId}|${usage.activity}|${detail}`;
    let row = this.waiting.get(key);
    if (!row) {
      if (this.waiting.size >= MAX_WAITING) return;
      row = { day, tenantId, activity: usage.activity, detail, count: 0n, tokensIn: 0n, tokensOut: 0n, serverMs: 0n, bytes: 0n };
      this.waiting.set(key, row);
    }
    row.count += BigInt(Math.max(0, Math.round(usage.count ?? 1)));
    row.tokensIn += BigInt(Math.max(0, Math.round(usage.tokensIn ?? 0)));
    row.tokensOut += BigInt(Math.max(0, Math.round(usage.tokensOut ?? 0)));
    row.serverMs += BigInt(Math.max(0, Math.round(usage.serverMs ?? 0)));
    row.bytes += BigInt(Math.max(0, Math.round(usage.bytes ?? 0)));
  }

  /** Writes what has been measured. Safe to call at any time; tests call it to see the sums at once. */
  async flush() {
    if (this.waiting.size === 0) return;
    const rows = [...this.waiting.values()];
    this.waiting = new Map();
    let written = 0;
    try {
      for (const row of rows) {
        const cost = costNanos(row, await this.ratesOn(row.day), row.day);
        await this.db.execute(sql`
          INSERT INTO cost_usage_daily (day, tenant_id, activity, detail, count, tokens_in, tokens_out, server_ms, bytes, cost_nanos)
          VALUES (${row.day}::date, ${row.tenantId}::uuid, ${row.activity}, ${row.detail}, ${row.count.toString()}::bigint, ${row.tokensIn.toString()}::bigint,
            ${row.tokensOut.toString()}::bigint, ${row.serverMs.toString()}::bigint, ${row.bytes.toString()}::bigint, ${cost.toString()}::bigint)
          ON CONFLICT (day, tenant_id, activity, detail) DO UPDATE SET
            count = cost_usage_daily.count + EXCLUDED.count,
            tokens_in = cost_usage_daily.tokens_in + EXCLUDED.tokens_in,
            tokens_out = cost_usage_daily.tokens_out + EXCLUDED.tokens_out,
            server_ms = cost_usage_daily.server_ms + EXCLUDED.server_ms,
            bytes = cost_usage_daily.bytes + EXCLUDED.bytes,
            cost_nanos = cost_usage_daily.cost_nanos + EXCLUDED.cost_nanos,
            updated_at = now()`);
        written += 1;
      }
    } catch (error) {
      // Keep what was not written for the next try, unless too much is waiting already.
      for (const row of rows.slice(written)) {
        const key = `${row.day}|${row.tenantId}|${row.activity}|${row.detail}`;
        const now = this.waiting.get(key);
        if (now) {
          now.count += row.count;
          now.tokensIn += row.tokensIn;
          now.tokensOut += row.tokensOut;
          now.serverMs += row.serverMs;
          now.bytes += row.bytes;
        } else if (this.waiting.size < MAX_WAITING) this.waiting.set(key, row);
      }
      this.logger.warn({ err: error instanceof Error ? error.message : String(error), waiting: this.waiting.size }, "usage not written yet");
    }
  }

  /** The rates in force on a day, kept for 10 minutes. */
  async ratesOn(day: string): Promise<Rates> {
    const cached = this.rates.get(day);
    if (cached && Date.now() - cached.at < 600_000) return cached.rates;
    const result = await this.db.execute(sql`
      SELECT DISTINCT ON (key) key, usd::text AS usd FROM cost_rates WHERE effective_from <= ${day}::date ORDER BY key, effective_from DESC`);
    const list = (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as { key: CostRateKey; usd: string }[];
    const rates = ratesPerUnit(Object.fromEntries(list.map((row) => [row.key, row.usd])));
    this.rates.set(day, { rates, at: Date.now() });
    return rates;
  }

  /** What is stored for a business on a day: a reading that replaces the day's last one, not one that adds up. */
  async setStorage(day: string, tenantId: string, detail: string, bytes: bigint) {
    const row: Measured = { activity: "storage", detail, count: 1n, tokensIn: 0n, tokensOut: 0n, serverMs: 0n, bytes };
    const cost = costNanos(row, await this.ratesOn(day), day);
    await this.db.execute(sql`
      INSERT INTO cost_usage_daily (day, tenant_id, activity, detail, count, bytes, cost_nanos)
      VALUES (${day}::date, ${tenantId}::uuid, 'storage', ${detail}, 1, ${bytes.toString()}::bigint, ${cost.toString()}::bigint)
      ON CONFLICT (day, tenant_id, activity, detail) DO UPDATE SET bytes = EXCLUDED.bytes, cost_nanos = EXCLUDED.cost_nanos, updated_at = now()`);
  }

  /**
   * A price changed from a day: the days from then are priced again from what was measured, so every day shows what
   * it cost at the prices in force on it. At most 400 days back.
   */
  async reprice(fromDay: string) {
    this.rates.clear();
    const result = await this.db.execute(sql`
      SELECT day::text AS day, tenant_id, activity, detail, count::text, tokens_in::text, tokens_out::text, server_ms::text, bytes::text
      FROM cost_usage_daily WHERE day >= greatest(${fromDay}::date, current_date - 400) ORDER BY day`);
    const list = (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Record<string, string>[];
    let repriced = 0;
    for (const row of list) {
      const measured: Measured = {
        activity: row.activity as Measured["activity"],
        detail: row.detail ?? "",
        count: BigInt(row.count ?? "0"),
        tokensIn: BigInt(row.tokens_in ?? "0"),
        tokensOut: BigInt(row.tokens_out ?? "0"),
        serverMs: BigInt(row.server_ms ?? "0"),
        bytes: BigInt(row.bytes ?? "0"),
      };
      const cost = costNanos(measured, await this.ratesOn(row.day as string), row.day as string);
      await this.db.execute(sql`
        UPDATE cost_usage_daily SET cost_nanos = ${cost.toString()}::bigint
        WHERE day = ${row.day}::date AND tenant_id = ${row.tenant_id}::uuid AND activity = ${row.activity} AND detail = ${row.detail}`);
      repriced += 1;
    }
    return repriced;
  }
}
