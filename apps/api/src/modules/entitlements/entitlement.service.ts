import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import { planLimitsSchema, planShowLimits, type PlanFeature, type PlanLimit, type PlanLimits, type PlanShowLimits } from "@bizora/contracts";
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase } from "../../db/database.js";
import { billingPayments, branches, invitations, memberships, organizationPlans, plans, shopDevices, subscriptions } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";

const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];

/** New businesses start on the Free plan (ADR-084). */
export const DEFAULT_PLAN_CODE = "free";

const LIMIT_MESSAGES: Record<PlanLimit, string> = {
  max_branches: "Your plan allows {limit} shop(s). To add another, ask Bukzora support to raise your plan.",
  max_staff: "Your plan allows {limit} staff besides the owner. To add more, ask Bukzora support to raise your plan.",
  max_devices: "Your plan allows {limit} shop phone(s). Turn off Shop mode on another phone, or ask Bukzora support to raise your plan.",
};

export type PlanUsage = Record<PlanLimit, number>;

/**
 * Plan limits and features (Addendum v1.2 §12). Enforced on the server when creating
 * branches, staff (PIN staff and invitations) and shop devices. No billing yet.
 *
 * Staff usage counts every active membership except owners, plus pending, unexpired invitations,
 * so invitations cannot be used to get around the staff limit.
 */
@Injectable()
export class EntitlementService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  defaultPlanCode(): string {
    return this.env.DEFAULT_PLAN_CODE ?? DEFAULT_PLAN_CODE;
  }

  /** Give a new organization the default plan. Call inside the transaction that creates it. */
  async assignDefaultPlan(tenantId: string, store: Pick<AppDatabase, "insert"> = this.db) {
    await store
      .insert(organizationPlans)
      .values({ tenantId, planCode: this.defaultPlanCode() })
      .onConflictDoNothing();
  }

  /** Today in the business's own time zone, as YYYY-MM-DD: plans start and end on its calendar (ADR-087). */
  async today(tenantId: string): Promise<string> {
    const result = await this.db.execute(sql`
      SELECT to_char((now() AT TIME ZONE coalesce((SELECT timezone FROM businesses WHERE tenant_id = ${tenantId} ORDER BY created_at LIMIT 1), 'UTC'))::date, 'YYYY-MM-DD') AS today`);
    const rows = (Array.isArray(result) ? result : ((result as { rows?: { today: string }[] }).rows ?? [])) as { today: string }[];
    return rows[0]?.today ?? new Date().toISOString().slice(0, 10);
  }

  /** The subscription in force today, if any: the latest to start among those covering today and not ended early. */
  async current(tenantId: string, today?: string) {
    const day = today ?? (await this.today(tenantId));
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.endedEarlyAt), lte(subscriptions.startsOn, day), gte(subscriptions.endsOn, day)))
      .orderBy(desc(subscriptions.startsOn), desc(subscriptions.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * The plan in force (ADR-087): a subscription covering today, with its numbers as they were when it was switched on;
   * otherwise the business's base plan (Free for nearly everyone). Numbers set for this business in the Admin portal
   * win over both (ADR-039).
   */
  async plan(tenantId: string): Promise<{ code: string; name: string; limits: PlanLimits; endsOn: string | null; source: "payment" | "free_time" | null }> {
    const [base] = await this.db
      .select({ code: plans.code, name: plans.name, limits: plans.limits, overrides: organizationPlans.limitOverrides })
      .from(organizationPlans)
      .innerJoin(plans, eq(organizationPlans.planCode, plans.code))
      .where(eq(organizationPlans.tenantId, tenantId))
      .limit(1);
    const overrides = base?.overrides ?? {};
    const running = await this.current(tenantId);
    if (running) {
      return { code: running.planCode, name: running.planName, limits: planLimitsSchema.parse({ ...(running.limits as object), ...overrides }), endsOn: running.endsOn, source: running.source };
    }
    if (base) {
      return { code: base.code, name: base.name, limits: planLimitsSchema.parse({ ...(base.limits as object), ...overrides }), endsOn: null, source: null };
    }
    const [fallback] = await this.db.select().from(plans).where(eq(plans.code, DEFAULT_PLAN_CODE)).limit(1);
    if (!fallback) {
      throw new ApiError("PLAN_MISSING", "No plan is configured for this workspace.", 500);
    }
    return { code: fallback.code, name: fallback.name, limits: planLimitsSchema.parse(fallback.limits), endsOn: null, source: null };
  }

  async usage(tenantId: string): Promise<PlanUsage> {
    const [branchRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(branches)
      // Closed shops do not count towards the plan (ADR-032).
      .where(and(eq(branches.tenantId, tenantId), isNull(branches.closedAt)));
    const [memberRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(memberships)
      // ADR-122: a login waiting for approval holds its place, so approving it never goes over the plan.
      .where(and(eq(memberships.tenantId, tenantId), inArray(memberships.status, ["ACTIVE", "PENDING"]), ne(memberships.role, "OWNER")));
    const [inviteRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(invitations)
      .where(
        and(eq(invitations.tenantId, tenantId), eq(invitations.status, "PENDING"), gt(invitations.expiresAt, new Date())),
      );
    const [deviceRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(shopDevices)
      .where(and(eq(shopDevices.tenantId, tenantId), isNull(shopDevices.revokedAt)));
    return {
      max_branches: branchRow?.total ?? 0,
      max_staff: (memberRow?.total ?? 0) + (inviteRow?.total ?? 0),
      max_devices: deviceRow?.total ?? 0,
    };
  }

  async summary(tenantId: string) {
    const [plan, usage, today] = await Promise.all([this.plan(tenantId), this.usage(tenantId), this.today(tenantId)]);
    const daysLeft = plan.endsOn ? Math.round((Date.parse(plan.endsOn) - Date.parse(today)) / 86_400_000) + 1 : null;
    // ADR-089: a plan that starts after this one (renewed), so no "ending" banner; and a plan that ended in the last
    // 14 days while nothing else is in force, for the "plan ended" banner.
    const [next] = await this.db
      .select({ startsOn: subscriptions.startsOn, planName: subscriptions.planName })
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.endedEarlyAt), gt(subscriptions.startsOn, today)))
      .orderBy(asc(subscriptions.startsOn))
      .limit(1);
    let ended: { plan: string; endedOn: string } | null = null;
    if (!plan.source) {
      const rows = rowsOf<{ plan: string; ended_on: string }>(
        await this.db.execute(sql`
          SELECT plan_name AS plan, to_char(coalesce(least(ends_on, (ended_early_at AT TIME ZONE 'UTC')::date), ends_on), 'YYYY-MM-DD') AS ended_on
          FROM subscriptions
          WHERE tenant_id = ${tenantId}
            AND coalesce(least(ends_on, (ended_early_at AT TIME ZONE 'UTC')::date), ends_on) BETWEEN ${today}::date - 14 AND ${today}::date
            AND starts_on <= ${today}::date
          ORDER BY 2 DESC
          LIMIT 1`),
      );
      ended = rows[0] ? { plan: rows[0].plan, endedOn: rows[0].ended_on } : null;
    }
    return {
      plan: { code: plan.code, name: plan.name, endsOn: plan.endsOn, daysLeft, source: plan.source },
      next: next ? { plan: next.planName, startsOn: next.startsOn } : null,
      ended,
      limits: plan.limits,
      // ADR-103: photos a product, welcome-page photos and items online at a time (null: all).
      shows: planShowLimits(plan.limits),
      usage,
    };
  }

  /** The business's own plan history (ADR-087): each period and each payment Bukzora recorded, newest first. */
  async history(tenantId: string) {
    const [subs, pays] = await Promise.all([
      this.db.select().from(subscriptions).where(eq(subscriptions.tenantId, tenantId)).orderBy(desc(subscriptions.startsOn)),
      this.db.select().from(billingPayments).where(and(eq(billingPayments.tenantId, tenantId), isNull(billingPayments.voidedAt))).orderBy(desc(billingPayments.paidOn)),
    ]);
    return {
      periods: subs.map((row) => ({
        id: row.id,
        plan: row.planName,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        source: row.source,
        endedEarly: row.endedEarlyAt !== null,
      })),
      payments: pays.map((row) => ({ id: row.id, reference: `P-${row.number}`, amountMinor: row.amountMinor.toString(), currency: row.currency, method: row.method, paidOn: row.paidOn })),
    };
  }

  /** Throws PLAN_FEATURE (402) when the plan in force does not include a paid feature (ADR-087). */
  async assertFeature(tenantId: string, feature: PlanFeature, message: string) {
    if (!(await this.hasFeature(tenantId, feature))) throw new ApiError("PLAN_FEATURE", message, 402, [{ field: "feature", message: feature }]);
  }

  /** Throws PLAN_LIMIT (HTTP 402) when adding `adding` more would go over the plan limit. */
  async assertWithinLimit(tenantId: string, limit: PlanLimit, adding = 1) {
    const [plan, usage] = await Promise.all([this.plan(tenantId), this.usage(tenantId)]);
    const allowed = plan.limits[limit];
    if (usage[limit] + adding > allowed) {
      throw new ApiError("PLAN_LIMIT", LIMIT_MESSAGES[limit].replace("{limit}", String(allowed)), 402, [
        { field: limit, message: `${usage[limit]}/${allowed}` },
      ]);
    }
  }

  /**
   * Photos a product, welcome-page photos and online items the plan in force shows (ADR-103), with the plan's name for
   * the message when one is over. `capped` is true for a number lower than the most any plan allows.
   */
  async showLimits(tenantId: string): Promise<PlanShowLimits & { plan: string; capped: { productPhotos: boolean; homePhotos: boolean } }> {
    const plan = await this.plan(tenantId);
    const shown = planShowLimits(plan.limits);
    return { ...shown, plan: plan.name, capped: { productPhotos: plan.limits.max_photos_per_product !== undefined, homePhotos: plan.limits.max_home_photos !== undefined } };
  }

  async hasFeature(tenantId: string, feature: PlanFeature): Promise<boolean> {
    const plan = await this.plan(tenantId);
    return plan.limits.features[feature] === true;
  }
}
