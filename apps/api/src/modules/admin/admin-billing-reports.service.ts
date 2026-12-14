import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { toCsv } from "../exports/business-export.service.js";
import { AdminAuditService } from "./admin-audit.service.js";

type Actor = { staffId: string; staffEmail: string; ip: string | null };
type Row = Record<string, unknown>;
const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: Row[] }).rows ?? [])) as T[];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Each business's own day, in its time zone, as for the plan in force (ADR-087). */
const DAY = sql`
  day AS (
    SELECT o.id AS tenant_id, o.name AS business,
           (now() AT TIME ZONE coalesce((SELECT b.timezone FROM businesses b WHERE b.tenant_id = o.id ORDER BY b.created_at LIMIT 1), 'UTC'))::date AS today
    FROM organizations o
  )`;

/**
 * Ending soon and the payments report (ADR-089), for Finance and super admins. Read-only: sums are done by Postgres
 * on bigint kobo and sent as strings, never as JavaScript numbers.
 */
@Injectable()
export class AdminBillingReportsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
  ) {}

  /** Plans that end within `days` days with nothing after them, and plans that ended in the last 14 days, not renewed. */
  async endingSoon(days = 14) {
    const window = Math.min(Math.max(Math.trunc(days) || 14, 1), 60);
    const rows = rowsOf<{ tenant_id: string; business: string; plan: string; source: string; ends_on: string; days_left: number; ended_early: boolean }>(
      await this.db.execute(sql`
        WITH ${DAY},
        latest AS (
          SELECT DISTINCT ON (s.tenant_id) s.tenant_id, s.plan_name, s.source, s.ends_on, s.ended_early_at, s.starts_on
          FROM subscriptions s
          ORDER BY s.tenant_id, coalesce(least(s.ends_on, (s.ended_early_at AT TIME ZONE 'UTC')::date), s.ends_on) DESC, s.starts_on DESC
        )
        SELECT l.tenant_id, d.business, l.plan_name AS plan, l.source, to_char(l.ends_on, 'YYYY-MM-DD') AS ends_on,
               (coalesce(least(l.ends_on, (l.ended_early_at AT TIME ZONE 'UTC')::date), l.ends_on) - d.today)::int AS days_left,
               (l.ended_early_at IS NOT NULL) AS ended_early
        FROM latest l
        JOIN day d ON d.tenant_id = l.tenant_id
        WHERE coalesce(least(l.ends_on, (l.ended_early_at AT TIME ZONE 'UTC')::date), l.ends_on) - d.today BETWEEN -14 AND ${window}
        ORDER BY days_left ASC, d.business ASC`),
    );
    const item = (row: (typeof rows)[number]) => ({
      tenantId: row.tenant_id,
      business: row.business,
      plan: row.plan,
      source: row.source,
      endsOn: row.ends_on,
      daysLeft: Number(row.days_left),
      endedEarly: Boolean(row.ended_early),
    });
    return {
      days: window,
      ending: rows.filter((row) => Number(row.days_left) >= 0 && !row.ended_early).map(item),
      ended: rows.filter((row) => Number(row.days_left) < 0 || row.ended_early).map(item),
    };
  }

  /** Money Bukzora received, month by month (the day paid), and each payment in those months. Void payments are listed, not counted. */
  async payments(from: string | undefined, to: string | undefined) {
    const range = this.range(from, to);
    const [months, items] = await Promise.all([
      this.db.execute(sql`
        SELECT to_char(paid_on, 'YYYY-MM') AS month,
               count(*) FILTER (WHERE voided_at IS NULL)::int AS count,
               coalesce(sum(amount_minor) FILTER (WHERE voided_at IS NULL), 0)::text AS total_minor,
               count(*) FILTER (WHERE voided_at IS NOT NULL)::int AS voided
        FROM billing_payments
        WHERE paid_on >= ${range.start}::date AND paid_on < ${range.end}::date
        GROUP BY 1 ORDER BY 1 DESC`),
      this.items(range),
    ]);
    const rows = rowsOf<{ month: string; count: number; total_minor: string; voided: number }>(months);
    return {
      from: range.from,
      to: range.to,
      currency: "NGN",
      totalMinor: rows.reduce((sum, row) => sum + BigInt(row.total_minor), 0n).toString(),
      months: rows.map((row) => ({ month: row.month, count: Number(row.count), totalMinor: row.total_minor, voided: Number(row.voided) })),
      items,
    };
  }

  /** The same payments as a spreadsheet file. Each download is in the Staff log. */
  async paymentsCsv(from: string | undefined, to: string | undefined, actor: Actor) {
    const range = this.range(from, to);
    const items = await this.items(range);
    const names = ["receipt", "paid_on", "business", "amount", "currency", "method", "reference", "plan", "recorded_by", "void", "void_reason"];
    const csv = toCsv(
      names,
      items.map((item) => ({
        receipt: item.reference,
        paid_on: item.paidOn,
        business: item.business,
        amount: amountText(item.amountMinor),
        currency: item.currency,
        method: item.method,
        reference: item.bankReference,
        plan: item.plan,
        recorded_by: item.recordedBy,
        void: item.voided ? "yes" : "no",
        void_reason: item.voidReason,
      })),
      new Set(["business", "reference", "plan", "recorded_by", "void_reason"]),
    );
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action: "billing.payments_exported", targetType: "billing", targetId: null, tenantId: null, reason: null, metadata: { from: range.from, to: range.to, rows: items.length }, ip: actor.ip });
    return { csv, fileName: `bizora-payments-${range.from}-to-${range.to}.csv` };
  }

  private async items(range: { start: string; end: string }) {
    const rows = rowsOf<{
      id: string;
      number: number;
      tenant_id: string;
      business: string;
      amount_minor: string;
      currency: string;
      method: string;
      reference: string | null;
      paid_on: string;
      recorded_by: string | null;
      voided: boolean;
      void_reason: string | null;
      plan: string | null;
    }>(
      await this.db.execute(sql`
        SELECT p.id, p.number, p.tenant_id, o.name AS business, p.amount_minor::text AS amount_minor, p.currency, p.method, p.reference,
               to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, a.name AS recorded_by, (p.voided_at IS NOT NULL) AS voided, p.void_reason,
               (SELECT s.plan_name || CASE WHEN s.months IS NOT NULL THEN ', ' || s.months || ' mo' ELSE '' END FROM subscriptions s WHERE s.payment_id = p.id LIMIT 1) AS plan
        FROM billing_payments p
        JOIN organizations o ON o.id = p.tenant_id
        LEFT JOIN admin_staff a ON a.id = p.recorded_by_staff_id
        WHERE p.paid_on >= ${range.start}::date AND p.paid_on < ${range.end}::date
        ORDER BY p.paid_on DESC, p.number DESC
        LIMIT 5000`),
    );
    return rows.map((row) => ({
      id: row.id,
      reference: `P-${row.number}`,
      tenantId: row.tenant_id,
      business: row.business,
      amountMinor: row.amount_minor,
      currency: row.currency,
      method: row.method,
      bankReference: row.reference,
      paidOn: row.paid_on,
      recordedBy: row.recorded_by,
      voided: Boolean(row.voided),
      voidReason: row.void_reason,
      plan: row.plan,
    }));
  }

  /** Whole months, YYYY-MM, at most 24. Defaults to the last 12 months up to this one. */
  private range(from: string | undefined, to: string | undefined) {
    const now = new Date();
    const thisMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const last = to ?? thisMonth;
    const first = from ?? shiftMonth(last, -11);
    if (!MONTH.test(first) || !MONTH.test(last) || first > last) throw new ApiError("VALIDATION_FAILED", "Choose months like 2026-12, the first before the last.", 400);
    if (monthsBetween(first, last) > 24) throw new ApiError("VALIDATION_FAILED", "Choose at most 24 months at a time.", 400);
    return { from: first, to: last, start: `${first}-01`, end: `${shiftMonth(last, 1)}-01` };
  }
}

function shiftMonth(month: string, by: number) {
  const [year, value] = month.split("-").map(Number);
  const index = (year ?? 0) * 12 + ((value ?? 1) - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function monthsBetween(first: string, last: string) {
  const [a, b] = [first, last].map((month) => {
    const [year, value] = month.split("-").map(Number);
    return (year ?? 0) * 12 + (value ?? 1);
  });
  return (b ?? 0) - (a ?? 0) + 1;
}

/** 1500000 kobo → "15000.00", for a spreadsheet column (no currency sign, no thousands separators). */
export function amountText(minor: string) {
  const value = BigInt(minor);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}
