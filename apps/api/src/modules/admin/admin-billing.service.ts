import { Inject, Injectable } from "@nestjs/common";
import {
  billingPaymentSchema,
  billingPaymentVoidSchema,
  planCreateSchema,
  planEditSchema,
  planLimitsSchema,
  planPricesSchema,
  subscriptionEndSchema,
  subscriptionStartSchema,
  type PlanEdit,
} from "@bizora/contracts";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { adminStaff, billingPayments, organizationPlans, organizations, planPrices, plans, subscriptions } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { readPaymentProof } from "../billing/payment-proof.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { AdminPlanRequestsService } from "./admin-plan-requests.service.js";

type Actor = { staffId: string; staffEmail: string; ip: string | null };
type Row = Record<string, unknown>;
const rowsOf = (result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: Row[] }).rows ?? [])) as Row[];

/** The plan's own numbers and features, as stored, from what the Admin portal sends. */
function limitsFrom(input: PlanEdit, current: Record<string, unknown> = {}) {
  const features = { ...((current.features as Record<string, boolean>) ?? {}), ...input.features };
  // ADR-103: a number left out keeps what the plan has; null takes the limit away (the most there is).
  const keep = (key: string, value: number | null | undefined) => (value === undefined ? current[key] : (value ?? undefined));
  return planLimitsSchema.parse({
    max_branches: input.maxBranches,
    max_staff: input.maxStaff,
    max_devices: input.maxDevices,
    ai_monthly_credits: input.aiMonthlyCredits,
    max_photos_per_product: keep("max_photos_per_product", input.productPhotos),
    max_home_photos: keep("max_home_photos", input.homePhotos),
    max_online_items: keep("max_online_items", input.onlineItems),
    features,
  });
}

/** A proof of payment: a photo or a PDF of the transfer, checked to be what it says. */
function proofFrom(input: { contentType: string; dataBase64: string } | undefined) {
  if (!input) return null;
  return readPaymentProof(input);
}

/**
 * Plans, payments and subscriptions in the Admin portal (ADR-087). Bukzora sells plans by hand: staff record a payment
 * and switch a plan on for some months, or give free time. Nothing here is edited or deleted: payments are voided and
 * subscriptions ended early, each with a reason, and every action is in the Staff log.
 */
@Injectable()
export class AdminBillingService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(AdminPlanRequestsService) private readonly planRequests: AdminPlanRequestsService,
  ) {}

  async plans() {
    const [rows, prices, counts] = await Promise.all([
      this.db.select().from(plans).orderBy(asc(plans.kind), asc(plans.name)),
      this.db.select().from(planPrices).orderBy(asc(planPrices.months)),
      this.db.execute(sql`
        SELECT plan_code, count(DISTINCT tenant_id)::int AS businesses FROM subscriptions
        WHERE ended_early_at IS NULL AND ends_on >= current_date GROUP BY plan_code`),
    ]);
    const running = new Map(rowsOf(counts).map((row) => [String(row.plan_code), Number(row.businesses)]));
    return {
      items: rows.map((plan) => {
        const limits = planLimitsSchema.parse(plan.limits);
        return {
          code: plan.code,
          name: plan.name,
          kind: plan.kind,
          description: plan.description,
          retired: plan.retired,
          limits: {
            maxBranches: limits.max_branches,
            maxStaff: limits.max_staff,
            maxDevices: limits.max_devices,
            aiMonthlyCredits: limits.ai_monthly_credits ?? 0,
            productPhotos: limits.max_photos_per_product ?? null,
            homePhotos: limits.max_home_photos ?? null,
            onlineItems: limits.max_online_items ?? null,
          },
          features: { ai: limits.features.ai, online: limits.features.online, whatsapp_automation: limits.features.whatsapp_automation },
          prices: prices.filter((price) => price.planCode === plan.code).map((price) => ({ months: price.months, currency: price.currency, priceMinor: price.priceMinor.toString() })),
          subscribers: running.get(plan.code) ?? 0,
        };
      }),
    };
  }

  async createPlan(raw: unknown, actor: Actor) {
    const input = planCreateSchema.parse(raw ?? {});
    const [taken] = await this.db.select({ code: plans.code }).from(plans).where(eq(plans.code, input.code)).limit(1);
    if (taken) throw new ApiError("CONFLICT", "A plan with that code already exists.", 409, [{ field: "code", message: "Taken." }]);
    await this.db.insert(plans).values({ code: input.code, name: input.name, kind: "paid", description: input.description ?? null, limits: limitsFrom(input) });
    await this.log(actor, "plan.created", null, input.reason, { code: input.code });
    return this.plans();
  }

  /** Changing a plan applies to Free and base plans at once, and to new subscriptions; running ones keep their copy. */
  async updatePlan(code: string, raw: unknown, actor: Actor) {
    const input = planEditSchema.parse(raw ?? {});
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, code)).limit(1);
    if (!plan) throw new ApiError("NOT_FOUND", "Plan not found.", 404);
    if (input.retired && plan.kind === "free") throw new ApiError("CONFLICT", "The Free plan cannot be retired: every business returns to it.", 409);
    const limits = limitsFrom(input, plan.limits as Record<string, unknown>);
    await this.db
      .update(plans)
      .set({ name: input.name, description: input.description ?? null, limits, retired: input.retired ?? plan.retired, updatedAt: new Date() })
      .where(eq(plans.code, code));
    await this.log(actor, "plan.changed", null, input.reason, { code, from: plan.limits, to: limits, retired: input.retired ?? plan.retired });
    return this.plans();
  }

  async setPrices(code: string, raw: unknown, actor: Actor) {
    const input = planPricesSchema.parse(raw ?? {});
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, code)).limit(1);
    if (!plan) throw new ApiError("NOT_FOUND", "Plan not found.", 404);
    if (plan.kind !== "paid") throw new ApiError("CONFLICT", "Only paid plans have prices.", 409);
    await this.db.transaction(async (tx) => {
      await tx.delete(planPrices).where(and(eq(planPrices.planCode, code), eq(planPrices.currency, input.currency)));
      if (input.prices.length > 0) {
        await tx.insert(planPrices).values(input.prices.map((price) => ({ planCode: code, months: price.months, currency: input.currency, priceMinor: BigInt(price.priceMinor) })));
      }
    });
    await this.log(actor, "plan.prices_changed", null, input.reason, { code, prices: input.prices });
    return this.plans();
  }

  /** A business's plan now, every subscription and every payment, newest first. */
  async business(tenantId: string) {
    await this.requireBusiness(tenantId);
    const [summary, subs, pays, base] = await Promise.all([
      this.entitlements.summary(tenantId),
      this.db
        .select({ subscription: subscriptions, createdBy: adminStaff.name })
        .from(subscriptions)
        .innerJoin(adminStaff, eq(adminStaff.id, subscriptions.createdByStaffId))
        .where(eq(subscriptions.tenantId, tenantId))
        .orderBy(desc(subscriptions.startsOn), desc(subscriptions.createdAt)),
      this.db
        .select({ payment: billingPayments, recordedBy: adminStaff.name })
        .from(billingPayments)
        .innerJoin(adminStaff, eq(adminStaff.id, billingPayments.recordedByStaffId))
        .where(eq(billingPayments.tenantId, tenantId))
        .orderBy(desc(billingPayments.paidOn), desc(billingPayments.createdAt)),
      this.db.select({ code: organizationPlans.planCode }).from(organizationPlans).where(eq(organizationPlans.tenantId, tenantId)).limit(1),
    ]);
    const today = await this.entitlements.today(tenantId);
    const used = new Set(subs.map((row) => row.subscription.paymentId).filter(Boolean));
    return {
      today,
      basePlan: base[0]?.code ?? "free",
      current: summary.plan,
      subscriptions: subs.map(({ subscription: row, createdBy }) => ({
        id: row.id,
        planCode: row.planCode,
        planName: row.planName,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        source: row.source,
        months: row.months,
        paymentId: row.paymentId,
        reason: row.reason,
        createdBy,
        createdAt: row.createdAt.toISOString(),
        endedEarlyAt: row.endedEarlyAt?.toISOString() ?? null,
        endReason: row.endReason,
        state: row.endedEarlyAt ? "ended" : row.endsOn < today ? "over" : row.startsOn > today ? "waiting" : "running",
      })),
      payments: pays.map(({ payment: row, recordedBy }) => ({
        id: row.id,
        reference: `P-${row.number}`,
        amountMinor: row.amountMinor.toString(),
        currency: row.currency,
        method: row.method,
        bankReference: row.reference,
        paidOn: row.paidOn,
        note: row.note,
        hasProof: row.proofType !== null,
        recordedBy,
        createdAt: row.createdAt.toISOString(),
        voidedAt: row.voidedAt?.toISOString() ?? null,
        voidReason: row.voidReason,
        usedBySubscription: used.has(row.id),
      })),
    };
  }

  async recordPayment(tenantId: string, raw: unknown, actor: Actor) {
    const input = billingPaymentSchema.parse(raw ?? {});
    await this.requireBusiness(tenantId);
    const proof = proofFrom(input.proof);
    const id = newId();
    await this.db.insert(billingPayments).values({
      id,
      tenantId,
      amountMinor: BigInt(input.amountMinor),
      currency: input.currency,
      method: input.method,
      reference: input.reference ?? null,
      paidOn: input.paidOn,
      note: input.note ?? null,
      proof: proof?.data ?? null,
      proofType: proof?.type ?? null,
      recordedByStaffId: actor.staffId,
    });
    await this.log(actor, "billing.payment_recorded", tenantId, input.note ?? null, { paymentId: id, amountMinor: input.amountMinor, currency: input.currency, method: input.method, paidOn: input.paidOn });
    return { paymentId: id, ...(await this.business(tenantId)) };
  }

  /** A wrong payment is voided, never deleted. One that pays for a plan cannot be voided until that plan is ended. */
  async voidPayment(tenantId: string, paymentId: string, raw: unknown, actor: Actor) {
    const input = billingPaymentVoidSchema.parse(raw ?? {});
    const [payment] = await this.db.select().from(billingPayments).where(and(eq(billingPayments.id, paymentId), eq(billingPayments.tenantId, tenantId))).limit(1);
    if (!payment) throw new ApiError("NOT_FOUND", "Payment not found.", 404);
    if (payment.voidedAt) throw new ApiError("CONFLICT", "This payment is already voided.", 409);
    const [paying] = await this.db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(eq(subscriptions.paymentId, paymentId), isNull(subscriptions.endedEarlyAt)))
      .limit(1);
    if (paying) throw new ApiError("CONFLICT", "This payment pays for a plan. End that plan first, then void the payment.", 409);
    await this.db.update(billingPayments).set({ voidedAt: new Date(), voidedByStaffId: actor.staffId, voidReason: input.reason }).where(eq(billingPayments.id, paymentId));
    await this.log(actor, "billing.payment_voided", tenantId, input.reason, { paymentId, amountMinor: payment.amountMinor.toString() });
    return this.business(tenantId);
  }

  /**
   * Switches a plan on, for a recorded payment or as free time. It starts today, or the day after the last plan already
   * switched on ends, so paying early never loses days. Its numbers and features are copied from the plan as it is now.
   */
  async startSubscription(tenantId: string, raw: unknown, actor: Actor) {
    const input = subscriptionStartSchema.parse(raw ?? {});
    await this.requireBusiness(tenantId);
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, input.planCode)).limit(1);
    if (!plan || plan.kind !== "paid") throw new ApiError("VALIDATION_FAILED", "Pick a paid plan.", 400, [{ field: "planCode", message: "Not a paid plan." }]);
    if (plan.retired) throw new ApiError("CONFLICT", "This plan is retired and no longer sold.", 409);
    let priceMinor: bigint | null = null;
    if (input.source === "payment") {
      const [price] = await this.db.select().from(planPrices).where(and(eq(planPrices.planCode, plan.code), eq(planPrices.months, input.months))).limit(1);
      if (!price) throw new ApiError("CONFLICT", `${plan.name} has no price for ${input.months} month(s). Set its prices first.`, 409);
      priceMinor = price.priceMinor;
    }
    const today = await this.entitlements.today(tenantId);
    const started = await this.db.transaction(async (tx) => {
      // Serialise plan changes for one business, so two staff cannot both use the same days.
      await tx.execute(sql`SELECT id FROM organizations WHERE id = ${tenantId} FOR UPDATE`);
      if (input.source === "payment") {
        const [payment] = await tx.select().from(billingPayments).where(and(eq(billingPayments.id, input.paymentId), eq(billingPayments.tenantId, tenantId))).limit(1);
        if (!payment || payment.voidedAt) throw new ApiError("VALIDATION_FAILED", "Pick a payment recorded for this business.", 400, [{ field: "paymentId", message: "Not found." }]);
        const [taken] = await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.paymentId, payment.id)).limit(1);
        if (taken) throw new ApiError("CONFLICT", "That payment already paid for a plan.", 409);
      }
      const [latest] = rowsOf(
        await tx.execute(sql`SELECT max(ends_on)::text AS last FROM subscriptions WHERE tenant_id = ${tenantId} AND ended_early_at IS NULL AND ends_on >= ${today}::date`),
      );
      const last = latest?.last ? String(latest.last) : null;
      const length = input.source === "payment" ? sql`make_interval(months => ${input.months}) - interval '1 day'` : sql`make_interval(days => ${input.days - 1})`;
      const [dates] = rowsOf(
        await tx.execute(sql`
          WITH s AS (SELECT CASE WHEN ${input.start} = 'after_current' AND ${last}::date IS NOT NULL THEN ${last}::date + 1 ELSE ${today}::date END AS starts_on)
          SELECT starts_on::text AS starts_on, (starts_on + ${length})::date::text AS ends_on FROM s`),
      );
      const id = newId();
      await tx.insert(subscriptions).values({
        id,
        tenantId,
        planCode: plan.code,
        planName: plan.name,
        limits: plan.limits,
        startsOn: String(dates?.starts_on),
        endsOn: String(dates?.ends_on),
        source: input.source,
        paymentId: input.source === "payment" ? input.paymentId : null,
        months: input.source === "payment" ? input.months : null,
        priceMinor,
        reason: input.reason ?? null,
        createdByStaffId: actor.staffId,
      });
      // The business's open upgrade request is answered, and the owner is told (ADR-088).
      await this.planRequests.planStarted(tx, tenantId, { name: plan.name, endsOn: String(dates?.ends_on) });
      return { subscriptionId: id, startsOn: dates?.starts_on, endsOn: dates?.ends_on };
    });
    // Logged after the commit: the Staff log uses its own connection.
    await this.log(actor, input.source === "payment" ? "billing.plan_started" : "billing.free_time_given", tenantId, input.reason ?? null, {
      subscriptionId: started.subscriptionId,
      plan: plan.code,
      startsOn: started.startsOn,
      endsOn: started.endsOn,
      ...(input.source === "payment" ? { paymentId: input.paymentId, months: input.months } : { days: input.days }),
    });
    return { subscriptionId: started.subscriptionId, ...(await this.business(tenantId)) };
  }

  /** Ends a plan before its date, with a reason. The business is back on its base plan at once. */
  async endSubscription(tenantId: string, subscriptionId: string, raw: unknown, actor: Actor) {
    const input = subscriptionEndSchema.parse(raw ?? {});
    const [row] = await this.db.select().from(subscriptions).where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.tenantId, tenantId))).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Plan not found.", 404);
    if (row.endedEarlyAt) throw new ApiError("CONFLICT", "This plan was already ended.", 409);
    await this.db.update(subscriptions).set({ endedEarlyAt: new Date(), endedByStaffId: actor.staffId, endReason: input.reason }).where(eq(subscriptions.id, subscriptionId));
    await this.log(actor, "billing.plan_ended", tenantId, input.reason, { subscriptionId, plan: row.planCode, endsOn: row.endsOn });
    return this.business(tenantId);
  }

  /** The proof of a payment. Each look is in the Staff log. */
  async proof(tenantId: string, paymentId: string, actor: Actor) {
    const [row] = await this.db.select({ data: billingPayments.proof, type: billingPayments.proofType }).from(billingPayments).where(and(eq(billingPayments.id, paymentId), eq(billingPayments.tenantId, tenantId))).limit(1);
    if (!row?.data || !row.type) throw new ApiError("NOT_FOUND", "No proof with this payment.", 404);
    await this.log(actor, "billing.proof_viewed", tenantId, null, { paymentId });
    return { data: Buffer.from(row.data), type: row.type };
  }

  private async requireBusiness(id: string) {
    const [row] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, id)).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Business not found.", 404);
  }

  private async log(actor: Actor, action: string, tenantId: string | null, reason: string | null, metadata: Record<string, unknown>) {
    // A plan has a text code, not an id: it lives in metadata.code.
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action, targetType: tenantId ? "organization" : "plan", targetId: tenantId, tenantId, reason, metadata, ip: actor.ip });
  }
}
