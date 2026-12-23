import { Inject, Injectable } from "@nestjs/common";
import { AI_CREDIT_NANOS, AI_CREDITS_LOW_PERCENT, type AiCredits } from "@bizora/contracts";
import { and, asc, eq, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { businesses, memberships } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { costDay, dollarsToPico } from "../costs/cost-math.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { AccountNotificationsService } from "../spaces/account-notifications.service.js";

/** Whose credits: a business (the tenant) or a person's My Books. */
export type CreditScope = { scope: "business" | "user"; scopeId: string; allowance: number; timeZone: string };
/** What a read used, as Google bills it. Audio tokens are part of tokensIn. */
export type CreditUsage = { tokensIn: number; tokensOut: number; audioIn?: number };
/** A read under way: what was held for it, to be settled when it ends. */
export type CreditTicket = CreditScope & { month: string; held: bigint };

/** Held while a read is under way, so reads at the same moment can't all take the last credits. */
const HOLD = 3n * AI_CREDIT_NANOS;
const RATES_FOR_MS = 60_000;

const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as T[];

/** This month in a time zone, as its first day (YYYY-MM-01), and the first day of the next. */
export function creditMonth(timeZone: string, now = new Date()) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).format(now).split("-").map(Number) as [number, number];
  const pad = (value: number) => String(value).padStart(2, "0");
  return { month: `${year}-${pad(month)}-01`, resetsOn: month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01` };
}

/** Nanodollars of Google's price for a read's tokens, rounded up, from prices per 1M tokens. */
export function readNanos(usage: CreditUsage, prices: { input: string; audio: string; output: string }) {
  const tokensIn = BigInt(Math.max(0, Math.round(usage.tokensIn)));
  const audio = BigInt(Math.max(0, Math.min(Math.round(usage.audioIn ?? 0), Math.round(usage.tokensIn))));
  const out = BigInt(Math.max(0, Math.round(usage.tokensOut)));
  // Picodollars per token: the price per 1M tokens over 1M.
  const pico = (tokensIn - audio) * (dollarsToPico(prices.input) / 1_000_000n) + audio * (dollarsToPico(prices.audio) / 1_000_000n) + out * (dollarsToPico(prices.output) / 1_000_000n);
  return (pico + 999n) / 1000n;
}

/** Credits as people see them (ADR-120). */
export function creditsView(allowance: number, usedNanos: bigint, resetsOn: string): AiCredits {
  const allowed = BigInt(Math.max(0, allowance)) * AI_CREDIT_NANOS;
  const used = Number((usedNanos + AI_CREDIT_NANOS - 1n) / AI_CREDIT_NANOS);
  const leftNanos = allowed > usedNanos ? allowed - usedNanos : 0n;
  const state = leftNanos === 0n ? "out" : usedNanos * 100n >= allowed * BigInt(AI_CREDITS_LOW_PERCENT) ? "low" : "ok";
  return { allowance, used, left: Number(leftNanos / AI_CREDIT_NANOS), resetsOn, state };
}

/**
 * AI credits (ADR-120). A read may start while any credit is left; it then always finishes, even if it ends a little
 * over: the small grace the owner chose. After that, reads stop until the 1st. Owners, or the person for My Books,
 * are told once at 80% and once when none are left.
 */
@Injectable()
export class AiCreditsService {
  private prices: { at: number; value: { input: string; audio: string; output: string } } | null = null;

  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(AccountNotificationsService) private readonly accountNotifications: AccountNotificationsService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  /** A business's credits: its plan's credits a month, on the calendar of its first business. */
  async forBusiness(tenantId: string): Promise<CreditScope> {
    const allowance = (await this.entitlements.plan(tenantId)).limits.ai_monthly_credits ?? 0;
    const [first] = await this.db.select({ timeZone: businesses.timezone }).from(businesses).where(eq(businesses.tenantId, tenantId)).orderBy(asc(businesses.createdAt)).limit(1);
    return { scope: "business", scopeId: tenantId, allowance, timeZone: first?.timeZone ?? "Africa/Lagos" };
  }

  async status(owner: CreditScope, now = new Date()): Promise<AiCredits> {
    const { month, resetsOn } = creditMonth(owner.timeZone, now);
    const [row] = rowsOf<{ used: string }>(
      await this.db.execute(sql`SELECT used_nanos::text AS used FROM ai_credits WHERE scope = ${owner.scope} AND scope_id = ${owner.scopeId} AND month = ${month}`),
    );
    return creditsView(owner.allowance, BigInt(row?.used ?? "0"), resetsOn);
  }

  /** Holds credits for a read about to start, or refuses with AI_CREDITS_USED (402) when none are left. */
  async start(owner: CreditScope, now = new Date()): Promise<CreditTicket> {
    const { month, resetsOn } = creditMonth(owner.timeZone, now);
    const allowed = BigInt(Math.max(0, owner.allowance)) * AI_CREDIT_NANOS;
    const refuse = () =>
      new ApiError(
        "AI_CREDITS_USED",
        owner.scope === "business"
          ? `This month's AI credits are used up. They renew on ${resetsOn}. You can still type the rows, or ask Bukzora to upgrade your plan.`
          : `Your AI credits for this month are used up. They renew on ${resetsOn}. You can still type the record.`,
        402,
        [{ field: "credits", message: resetsOn }],
      );
    if (allowed === 0n) throw refuse();
    // One statement: the check and the hold, so two phones can't both take the last credits.
    const held = rowsOf<{ used: string }>(
      await this.db.execute(sql`
        INSERT INTO ai_credits (scope, scope_id, month, reserved_nanos)
        VALUES (${owner.scope}, ${owner.scopeId}, ${month}, ${HOLD.toString()}::bigint)
        ON CONFLICT (scope, scope_id, month) DO UPDATE SET reserved_nanos = ai_credits.reserved_nanos + ${HOLD.toString()}::bigint, updated_at = now()
        WHERE ai_credits.used_nanos + ai_credits.reserved_nanos < ${allowed.toString()}::bigint
        RETURNING used_nanos::text AS used`),
    );
    if (held.length === 0) throw refuse();
    return { ...owner, month, held: HOLD };
  }

  /**
   * Ends a read: lets go of what was held and takes what it cost. `usage` null (a read that failed) costs nothing.
   * Returns the credits after it.
   */
  async finish(ticket: CreditTicket, usage: CreditUsage | null): Promise<AiCredits> {
    const cost = usage ? readNanos(usage, await this.currentPrices()) : 0n;
    const [row] = rowsOf<{ used: string }>(
      await this.db.execute(sql`
        UPDATE ai_credits
        SET reserved_nanos = greatest(reserved_nanos - ${ticket.held.toString()}::bigint, 0),
            used_nanos = used_nanos + ${cost.toString()}::bigint,
            reads = reads + ${cost > 0n ? 1 : 0},
            updated_at = now()
        WHERE scope = ${ticket.scope} AND scope_id = ${ticket.scopeId} AND month = ${ticket.month}
        RETURNING used_nanos::text AS used`),
    );
    const resetsOn = creditMonth(ticket.timeZone, new Date(`${ticket.month}T12:00:00Z`)).resetsOn;
    const credits = creditsView(ticket.allowance, BigInt(row?.used ?? "0"), resetsOn);
    if (credits.state !== "ok") await this.warn(ticket, credits).catch(() => undefined);
    return credits;
  }

  /** Once a month for each warning: the first read to cross the line claims it. */
  private async warn(ticket: CreditTicket, credits: AiCredits) {
    const column = credits.state === "out" ? sql.raw("warned_out_at") : sql.raw("warned_low_at");
    const claimed = rowsOf<{ month: string }>(
      await this.db.execute(sql`
        UPDATE ai_credits SET ${column} = now()
        WHERE scope = ${ticket.scope} AND scope_id = ${ticket.scopeId} AND month = ${ticket.month} AND ${column} IS NULL
        RETURNING month::text AS month`),
    );
    if (claimed.length === 0) return;
    const kind = credits.state === "out" ? "ai.credits_out" : "ai.credits_low";
    const data = { endsOn: credits.resetsOn };
    if (ticket.scope === "user") {
      await this.accountNotifications.notify(this.db, { userIds: [ticket.scopeId], spaceId: null, kind, actorName: "Bukzora", data });
      return;
    }
    const owners = await this.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.tenantId, ticket.scopeId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
    await this.notifications.notify(this.db, ticket.scopeId, owners.map((owner) => owner.id), { kind, saleId: null, actorName: "Bukzora", data });
  }

  /** Today's prices on Admin › Costs (ADR-093), read at most once a minute. */
  private async currentPrices() {
    if (this.prices && Date.now() - this.prices.at < RATES_FOR_MS) return this.prices.value;
    const today = costDay(new Date());
    const rows = rowsOf<{ key: string; usd: string }>(
      await this.db.execute(sql`
        SELECT DISTINCT ON (key) key, usd::text AS usd FROM cost_rates
        WHERE key IN ('ai.input', 'ai.audio', 'ai.output') AND effective_from <= ${today}
        ORDER BY key, effective_from DESC`),
    );
    const price = (key: string) => rows.find((row) => row.key === key)?.usd ?? "0";
    // Sound with no price of its own is priced as text.
    const value = { input: price("ai.input"), audio: rows.some((row) => row.key === "ai.audio") ? price("ai.audio") : price("ai.input"), output: price("ai.output") };
    this.prices = { at: Date.now(), value };
    return value;
  }
}
