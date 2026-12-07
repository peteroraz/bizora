import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { costDay } from "./cost-math.js";
import { GOOGLE_BILL_SOURCE, type GoogleBillSource } from "./google-bill.js";
import { MeterService } from "./meter.service.js";

const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];

/** "12.3456789" dollars → 12345679 micros, rounded, from text so no amount passes through floating point. */
export function decimalToMicros(text: string) {
  const match = /^(-)?(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!match) return 0n;
  const whole = BigInt(match[2] || "0");
  const digits = ((match[3] ?? "") + "0000000").slice(0, 7);
  const sevenths = whole * 10_000_000n + BigInt(digits);
  const micros = (sevenths + 5n) / 10n;
  return match[1] ? -micros : micros;
}

/** How many days back Google's bill is read again each run: it keeps adding late usage for a few days. */
const BILL_DAYS = 5;

/**
 * The daily cost job (ADR-093), run by Cloud Scheduler: what each business stores today, and Google's bill for the
 * last few days, written again over what was there so late changes are taken in.
 */
@Injectable()
export class CostJobService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(MeterService) private readonly meter: MeterService,
    @Inject(GOOGLE_BILL_SOURCE) private readonly bill: GoogleBillSource,
  ) {}

  async run(now = new Date()) {
    await this.meter.flush();
    const storage = await this.storage(costDay(now));
    const bill = await this.importBill(costDay(new Date(now.getTime() - BILL_DAYS * 86_400_000)));
    return { day: costDay(now), businessesMeasured: storage, billLines: bill };
  }

  /**
   * What each business keeps in the database, from the size of its rows in every table that has a tenant_id
   * (photos included). Indexes and the database's own overhead are shared, not counted here.
   */
  async storage(day: string) {
    const tables = rowsOf<{ table_name: string }>(
      await this.db.execute(sql`
        SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = current_schema() AND c.column_name = 'tenant_id' AND c.table_name NOT LIKE 'cost\\_%'
        ORDER BY c.table_name`),
    );
    const bytes = new Map<string, bigint>();
    for (const { table_name: table } of tables) {
      const rows = rowsOf<{ tenant_id: string | null; bytes: string }>(
        await this.db.execute(sql`SELECT tenant_id::text AS tenant_id, sum(pg_column_size(t.*))::text AS bytes FROM ${sql.identifier(table)} t WHERE tenant_id IS NOT NULL GROUP BY tenant_id`),
      );
      for (const row of rows) if (row.tenant_id) bytes.set(row.tenant_id, (bytes.get(row.tenant_id) ?? 0n) + BigInt(row.bytes ?? "0"));
    }
    for (const [tenantId, size] of bytes) await this.meter.setStorage(day, tenantId, "database", size);
    return bytes.size;
  }

  /** Google's bill from a day, replacing what was there for those days. */
  async importBill(fromDay: string) {
    const lines = await this.bill.daysFrom(fromDay);
    if (lines.length === 0) return 0;
    const days = [...new Set(lines.map((line) => line.day))];
    await this.db.transaction(async (tx) => {
      for (const day of days) await tx.execute(sql`DELETE FROM cost_google_daily WHERE day = ${day}::date`);
      for (const line of lines) {
        await tx.execute(sql`
          INSERT INTO cost_google_daily (day, service, cost_micros, credits_micros, currency)
          VALUES (${line.day}::date, ${line.service.slice(0, 120)}, ${decimalToMicros(line.cost).toString()}::bigint, ${decimalToMicros(line.credits).toString()}::bigint, ${line.currency.slice(0, 3).toUpperCase()})
          ON CONFLICT (day, service) DO UPDATE SET cost_micros = cost_google_daily.cost_micros + EXCLUDED.cost_micros, credits_micros = cost_google_daily.credits_micros + EXCLUDED.credits_micros, imported_at = now()`);
      }
    });
    return lines.length;
  }
}
