import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import { sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { APP_ENV, DB } from "../../tokens.js";

type Row = Record<string, unknown>;
const rowsOf = (result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: Row[] }).rows ?? [])) as Row[];
const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
const iso = (value: unknown) => (value === null || value === undefined ? null : new Date(String(value)).toISOString());
const num = (value: unknown) => Number(value ?? 0);

/** Events of a business's own account that help support, never its sales, money or customers (ADR-086). */
const TIMELINE_ACTIONS = [
  "identity.register",
  "identity.workspace_created",
  "onboarding.completed",
  "terms.accepted",
  "organization.updated",
  "branding.updated",
  "business.hours_set",
  "branch.closed",
  "branch.locked",
  "branch.unlocked",
  "users.invited",
  "invitation.accepted",
  "invitation.revoked",
  "staff.created",
  "staff.deactivated",
  "staff.reactivated",
  "staff.roles_changed",
  "membership.changed",
  "shop_device.enrolled",
  "shop_device.revoked",
  "shop_device.suspended",
  "online.published",
  "online.unpublished",
  "import.saved",
  "business.exported",
  "products.exported",
  "identity.password_reset",
  "identity.email_verified",
  "user.signed_out_everywhere",
];

/** A support code: the first 8 characters of a request id. */
const SUPPORT_CODE = /^[0-9a-f]{8}$/i;
/** A sale or invoice number as printed: letters, digits and dashes. */
const DOCUMENT_NUMBER = /^[A-Za-z]{1,6}-?[A-Za-z0-9-]{2,18}$/;

/** What makes a business need someone to look, in the order support should care. */
export const ATTENTION_REASONS = ["errors", "sync_refused", "email_failed", "gone_quiet", "setup_stuck", "invite_waiting"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

/**
 * Support tools in the Admin portal (ADR-086): look up a support code or a sale number, a business's timeline, the
 * businesses that need attention, and which emails a person was sent.
 */
@Injectable()
export class AdminSupportToolsService {
  /** Replaced in tests; the provider's status check is the only call out. */
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init);

  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** A support code finds what went wrong; a sale or invoice number finds which business it belongs to. */
  async lookup(raw: string) {
    const q = raw.trim();
    const errors = SUPPORT_CODE.test(q)
      ? rowsOf(
          await this.db.execute(sql`
            SELECT e.code, e.status, e.error_code, e.message, e.method, e.path, e.created_at, e.tenant_id, o.name AS business, u.display_name AS person, u.id AS user_id
            FROM error_events e LEFT JOIN organizations o ON o.id = e.tenant_id LEFT JOIN users u ON u.id = e.user_id
            WHERE e.code = ${q.toLowerCase()} ORDER BY e.created_at DESC LIMIT 20`),
        ).map((row) => ({
          code: text(row.code),
          status: num(row.status),
          errorCode: text(row.error_code),
          message: text(row.message),
          action: `${text(row.method)} ${text(row.path)}`,
          at: iso(row.created_at),
          businessId: text(row.tenant_id),
          business: text(row.business),
          userId: text(row.user_id),
          person: text(row.person),
        }))
      : [];
    const sales = DOCUMENT_NUMBER.test(q)
      ? rowsOf(
          await this.db.execute(sql`
            SELECT DISTINCT o.id, o.name FROM sales s JOIN organizations o ON o.id = s.tenant_id
            WHERE upper(s.sale_number) = upper(${q}) OR upper(s.invoice_number) = upper(${q}) LIMIT 20`),
        ).map((row) => ({ businessId: text(row.id), business: text(row.name) }))
      : [];
    return { errors, sales };
  }

  /** The business's story, newest first: its account, staff, phones, Bukzora's own actions, and what went wrong. */
  async timeline(tenantId: string) {
    const [organization] = rowsOf(await this.db.execute(sql`SELECT id, created_at FROM organizations WHERE id = ${tenantId}`));
    if (!organization) throw new ApiError("NOT_FOUND", "Business was not found.", 404);
    const actions = sql.join(
      TIMELINE_ACTIONS.map((action) => sql`${action}`),
      sql`, `,
    );
    const [account, staffActions, milestones, refusals, faults, emails, cases] = await Promise.all([
      this.db.execute(sql`
        SELECT a.action, a.created_at, u.display_name AS actor FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.tenant_id = ${tenantId} AND a.action IN (${actions}) ORDER BY a.created_at DESC LIMIT 100`),
      this.db.execute(sql`SELECT action, staff_email, reason, created_at FROM admin_audit WHERE tenant_id = ${tenantId} ORDER BY created_at DESC LIMIT 50`),
      this.db.execute(sql`
        SELECT (SELECT min(created_at) FROM products WHERE tenant_id = ${tenantId}) AS first_product,
          (SELECT min(created_at) FROM sales WHERE tenant_id = ${tenantId}) AS first_sale,
          (SELECT max(created_at) FROM sales WHERE tenant_id = ${tenantId}) AS last_sale`),
      this.db.execute(sql`
        SELECT date_trunc('day', occurred_at) AS day, count(*) AS total, max(occurred_at) AS last_at FROM pilot_events
        WHERE tenant_id = ${tenantId} AND event = 'sync.rejected' AND occurred_at > now() - interval '30 days' GROUP BY 1`),
      this.db.execute(sql`
        SELECT date_trunc('day', created_at) AS day, count(*) AS total, max(created_at) AS last_at, max(code) AS code FROM error_events
        WHERE tenant_id = ${tenantId} AND status >= 500 GROUP BY 1`),
      this.db.execute(sql`
        SELECT d.kind, d.created_at FROM email_deliveries d
        WHERE d.status = 'failed' AND d.created_at > now() - interval '30 days' AND lower(d.to_address) IN (
          SELECT lower(u.email) FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = ${tenantId} AND u.email IS NOT NULL
          UNION SELECT lower(i.email) FROM invitations i WHERE i.tenant_id = ${tenantId} AND i.email IS NOT NULL)
        ORDER BY d.created_at DESC LIMIT 20`),
      this.db.execute(sql`SELECT number, title, source, created_at, solved_at FROM support_cases WHERE tenant_id = ${tenantId} ORDER BY created_at DESC LIMIT 30`),
    ]);
    type Item = { at: string; kind: string; who: string | null; detail: string | null; count?: number };
    const items: Item[] = [{ at: iso(organization.created_at) ?? "", kind: "signed_up", who: null, detail: null }];
    for (const row of rowsOf(account)) items.push({ at: iso(row.created_at) ?? "", kind: `account.${text(row.action)}`, who: text(row.actor), detail: null });
    for (const row of rowsOf(staffActions)) items.push({ at: iso(row.created_at) ?? "", kind: `bizora.${text(row.action)}`, who: text(row.staff_email), detail: text(row.reason) });
    const [first] = rowsOf(milestones);
    if (first?.first_product) items.push({ at: iso(first.first_product) ?? "", kind: "first_product", who: null, detail: null });
    if (first?.first_sale) items.push({ at: iso(first.first_sale) ?? "", kind: "first_sale", who: null, detail: null });
    if (first?.last_sale && iso(first.last_sale) !== iso(first.first_sale)) items.push({ at: iso(first.last_sale) ?? "", kind: "last_sale", who: null, detail: null });
    for (const row of rowsOf(refusals)) items.push({ at: iso(row.last_at) ?? "", kind: "sync_refused", who: null, detail: null, count: num(row.total) });
    for (const row of rowsOf(faults)) items.push({ at: iso(row.last_at) ?? "", kind: "server_errors", who: null, detail: text(row.code), count: num(row.total) });
    for (const row of rowsOf(emails)) items.push({ at: iso(row.created_at) ?? "", kind: "email_failed", who: null, detail: text(row.kind) });
    for (const row of rowsOf(cases)) {
      const detail = `C-${num(row.number)} · ${text(row.title) ?? ""}`;
      items.push({ at: iso(row.created_at) ?? "", kind: row.source === "report" ? "case_reported" : "case_opened", who: null, detail });
      if (row.solved_at) items.push({ at: iso(row.solved_at) ?? "", kind: "case_solved", who: null, detail });
    }
    items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { items: items.slice(0, 150) };
  }

  /**
   * Businesses that need someone to look, with why (ADR-086). Sample businesses are left out. Each rule is simple
   * and visible, so support can trust and explain it.
   */
  async attention() {
    const rows = rowsOf(
      await this.db.execute(sql`
        WITH real AS (SELECT id, name, phone_e164, created_at, onboarding_completed_at FROM organizations WHERE NOT is_sample),
        reasons AS (
          SELECT id AS tenant_id, 'setup_stuck' AS reason, 1 AS total, created_at AS since FROM real
            WHERE onboarding_completed_at IS NULL AND created_at < now() - interval '2 days' AND created_at > now() - interval '30 days'
          UNION ALL
          SELECT s.tenant_id, 'gone_quiet', count(*), max(s.created_at) FROM sales s JOIN real r ON r.id = s.tenant_id
            GROUP BY s.tenant_id HAVING max(s.created_at) < now() - interval '3 days' AND max(s.created_at) > now() - interval '30 days'
          UNION ALL
          SELECT tenant_id, 'sync_refused', count(*), max(occurred_at) FROM pilot_events
            WHERE event = 'sync.rejected' AND occurred_at > now() - interval '7 days' GROUP BY tenant_id HAVING count(*) >= 3
          UNION ALL
          SELECT tenant_id, 'errors', count(*), max(created_at) FROM error_events
            WHERE status >= 500 AND tenant_id IS NOT NULL AND created_at > now() - interval '7 days' GROUP BY tenant_id HAVING count(*) >= 3
          UNION ALL
          SELECT tenant_id, 'invite_waiting', count(*), min(created_at) FROM invitations
            WHERE status = 'PENDING' AND created_at < now() - interval '3 days' AND expires_at > now() - interval '7 days' GROUP BY tenant_id
          UNION ALL
          SELECT m.tenant_id, 'email_failed', count(DISTINCT d.id), max(d.created_at) FROM email_deliveries d
            JOIN users u ON lower(u.email) = lower(d.to_address) JOIN memberships m ON m.user_id = u.id
            WHERE d.status = 'failed' AND d.created_at > now() - interval '7 days' GROUP BY m.tenant_id
        )
        SELECT r.id, r.name, r.phone_e164, x.reason, x.total, x.since,
          (SELECT u.display_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = r.id AND m.role = 'OWNER' LIMIT 1) AS owner,
          (SELECT max(s.last_used_at) FROM sessions s WHERE s.tenant_id = r.id) AS last_active
        FROM reasons x JOIN real r ON r.id = x.tenant_id
        ORDER BY r.name`),
    );
    const businesses = new Map<string, { id: string; name: string; phone: string | null; owner: string | null; lastActive: string | null; reasons: { reason: AttentionReason; count: number; since: string | null }[] }>();
    for (const row of rows) {
      const id = String(row.id);
      const entry = businesses.get(id) ?? { id, name: String(row.name), phone: text(row.phone_e164), owner: text(row.owner), lastActive: iso(row.last_active), reasons: [] };
      entry.reasons.push({ reason: String(row.reason) as AttentionReason, count: num(row.total), since: iso(row.since) });
      businesses.set(id, entry);
    }
    const rank = (reason: AttentionReason) => ATTENTION_REASONS.indexOf(reason);
    const items = [...businesses.values()]
      .map((entry) => ({ ...entry, reasons: entry.reasons.sort((a, b) => rank(a.reason) - rank(b.reason)) }))
      .sort((a, b) => rank(a.reasons[0]?.reason ?? "invite_waiting") - rank(b.reasons[0]?.reason ?? "invite_waiting") || b.reasons.length - a.reasons.length);
    return { items };
  }

  /** The emails a person was sent or that failed, newest first. */
  async emails(userId: string) {
    const [user] = rowsOf(await this.db.execute(sql`SELECT email FROM users WHERE id = ${userId}`));
    if (!user) throw new ApiError("NOT_FOUND", "Person not found.", 404);
    if (!user.email) return { items: [] };
    const rows = rowsOf(
      await this.db.execute(sql`
        SELECT id, kind, subject, status, provider_id, created_at FROM email_deliveries WHERE lower(to_address) = lower(${String(user.email)})
        ORDER BY created_at DESC LIMIT 30`),
    );
    return { items: rows.map((row) => ({ id: String(row.id), kind: text(row.kind), subject: text(row.subject), status: text(row.status), canCheck: Boolean(row.provider_id), at: iso(row.created_at) })) };
  }

  /** Asks the email provider what happened to one email: delivered, bounced, marked as spam… */
  async emailStatus(userId: string, emailId: string) {
    const [row] = rowsOf(
      await this.db.execute(sql`
        SELECT d.provider_id FROM email_deliveries d JOIN users u ON lower(u.email) = lower(d.to_address) WHERE d.id = ${emailId} AND u.id = ${userId}`),
    );
    if (!row) throw new ApiError("NOT_FOUND", "Email not found.", 404);
    if (!row.provider_id || !this.env.EMAIL_API_KEY) return { status: "unknown" as const };
    try {
      const response = await this.fetcher(`https://api.resend.com/emails/${encodeURIComponent(String(row.provider_id))}`, {
        headers: { authorization: `Bearer ${this.env.EMAIL_API_KEY}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return { status: "unknown" as const };
      const body = (await response.json()) as { last_event?: unknown };
      const event = typeof body.last_event === "string" ? body.last_event : "unknown";
      return { status: event.replace(/[^a-z_]/g, "").slice(0, 30) || "unknown" };
    } catch {
      return { status: "unknown" as const };
    }
  }
}
