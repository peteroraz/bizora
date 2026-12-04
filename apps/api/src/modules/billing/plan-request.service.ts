import { Inject, Injectable } from "@nestjs/common";
import { PAID_FEATURES, planPaidSchema, planRequestSchema, uuidSchema } from "@bizora/contracts";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { billingPayments, billingSettings, organizations, planOffers, planRequests, plans, subscriptions, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { receiptModel, renderReceipt } from "./payment-receipt.js";

const OPEN = ["open", "offered", "paid_claimed"] as const;

type Limits = { max_branches?: number; max_staff?: number; max_devices?: number; ai_daily_reads?: number; features?: Record<string, boolean> };

/**
 * Asking Bizora to upgrade or renew (ADR-088). The owner says what they need; Bizora answers with an offer (plan,
 * length, price, valid until) and its bank details; the owner pays by transfer and says so; Bizora records the payment
 * and switches the plan on (ADR-087), which closes the request.
 */
@Injectable()
export class PlanRequestService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
  ) {}

  /** Paid plans an owner can ask for: what each allows, not its price (Bizora answers with an offer). */
  async options() {
    const rows = await this.db.select().from(plans).where(and(eq(plans.kind, "paid"), eq(plans.retired, false))).orderBy(asc(plans.name));
    return {
      items: rows.map((plan) => {
        const limits = (plan.limits ?? {}) as Limits;
        return {
          code: plan.code,
          name: plan.name,
          description: plan.description,
          limits: { maxBranches: limits.max_branches ?? 0, maxStaff: limits.max_staff ?? 0, maxDevices: limits.max_devices ?? 0, aiDailyReads: limits.ai_daily_reads ?? 0 },
          features: Object.fromEntries(PAID_FEATURES.map((feature) => [feature, limits.features?.[feature] !== false])),
        };
      }),
    };
  }

  /** The business's open request, Bizora's latest offer on it, and where to pay. */
  async current(tenantId: string) {
    const [request] = await this.db
      .select()
      .from(planRequests)
      .where(and(eq(planRequests.tenantId, tenantId), inArray(planRequests.status, [...OPEN])))
      .limit(1);
    if (!request) return { request: null, offer: null, pay: null };
    const [offer] = await this.db
      .select()
      .from(planOffers)
      .where(and(eq(planOffers.requestId, request.id), isNull(planOffers.withdrawnAt)))
      .orderBy(desc(planOffers.createdAt))
      .limit(1);
    const [planName] = request.planCode ? await this.db.select({ name: plans.name }).from(plans).where(eq(plans.code, request.planCode)).limit(1) : [];
    const today = await this.entitlements.today(tenantId);
    const settings = offer ? await this.settings() : null;
    return {
      request: {
        id: request.id,
        reference: `R-${request.number}`,
        status: request.status,
        planName: planName?.name ?? null,
        months: request.months,
        note: request.note,
        paidNote: request.paidNote,
        createdAt: request.createdAt.toISOString(),
      },
      offer: offer
        ? {
            id: offer.id,
            planCode: offer.planCode,
            planName: offer.planName,
            months: offer.months,
            currency: offer.currency,
            priceMinor: offer.priceMinor.toString(),
            validUntil: offer.validUntil,
            expired: offer.validUntil < today,
            message: offer.message,
          }
        : null,
      pay: settings
        ? { bankName: settings.bankName, accountName: settings.accountName, accountNumber: settings.accountNumber, note: settings.paymentNote, reference: `R-${request.number}` }
        : null,
    };
  }

  async create(tenant: TenantContext, raw: unknown) {
    const input = planRequestSchema.parse(raw);
    if (input.planCode) {
      const [plan] = await this.db.select().from(plans).where(eq(plans.code, input.planCode)).limit(1);
      if (!plan || plan.kind !== "paid" || plan.retired) throw new ApiError("VALIDATION_FAILED", "Choose one of Bizora's plans, or leave it to Bizora.", 400, [{ field: "planCode", message: "Unknown plan." }]);
    }
    const [user] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, tenant.userId)).limit(1);
    try {
      await this.db.insert(planRequests).values({
        id: newId(),
        tenantId: tenant.tenantId,
        requestedByMembershipId: tenant.membershipId,
        requestedByName: user?.name ?? "Owner",
        planCode: input.planCode ?? null,
        months: input.months ?? null,
        note: input.note || null,
      });
    } catch (error) {
      if (String((error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code) === "23505") {
        throw new ApiError("REQUEST_OPEN", "You already asked Bizora. Wait for the answer here, or cancel that request first.", 409);
      }
      throw error;
    }
    return this.current(tenant.tenantId);
  }

  async cancel(tenant: TenantContext) {
    const updated = await this.db
      .update(planRequests)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(planRequests.tenantId, tenant.tenantId), inArray(planRequests.status, [...OPEN])))
      .returning({ id: planRequests.id });
    if (updated.length === 0) throw new ApiError("NOT_FOUND", "There is no request to cancel.", 404);
    return this.current(tenant.tenantId);
  }

  /** "I've paid": Bizora looks for the money. Only with an offer that is still valid. */
  async paid(tenant: TenantContext, raw: unknown) {
    const input = planPaidSchema.parse(raw);
    const now = await this.current(tenant.tenantId);
    if (!now.request || !now.offer) throw new ApiError("NO_OFFER", "Bizora has not sent you an offer yet.", 409);
    if (now.offer.expired) throw new ApiError("OFFER_EXPIRED", "This offer has ended. Ask Bizora for a new one before you pay.", 409);
    await this.db
      .update(planRequests)
      .set({ status: "paid_claimed", paidNote: input.note || null, paidClaimedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(planRequests.id, now.request.id), eq(planRequests.tenantId, tenant.tenantId)));
    return this.current(tenant.tenantId);
  }

  async settings() {
    const [row] = await this.db.select().from(billingSettings).where(eq(billingSettings.id, 1)).limit(1);
    return row ?? { companyName: "Bizora", companyAddress: null, companyContact: null, bankName: null, accountName: null, accountNumber: null, paymentNote: null, updatedAt: new Date(0), updatedByStaffId: null, id: 1 };
  }

  /** The receipt PDF for one payment. Owners get receipts for payments that stand; Bizora staff also for void ones. */
  async receipt(tenantId: string, paymentId: string, options: { allowVoided: boolean }) {
    if (!uuidSchema.safeParse(paymentId).success) throw new ApiError("NOT_FOUND", "Payment was not found.", 404);
    const [payment] = await this.db
      .select()
      .from(billingPayments)
      .where(and(eq(billingPayments.id, paymentId), eq(billingPayments.tenantId, tenantId)))
      .limit(1);
    if (!payment || (payment.voidedAt && !options.allowVoided)) throw new ApiError("NOT_FOUND", "Payment was not found.", 404);
    const [[business], [period], company] = await Promise.all([
      this.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tenantId)).limit(1),
      this.db
        .select({ planName: subscriptions.planName, months: subscriptions.months, startsOn: subscriptions.startsOn, endsOn: subscriptions.endsOn })
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, tenantId), eq(subscriptions.paymentId, paymentId)))
        .limit(1),
      this.settings(),
    ]);
    const model = receiptModel({
      company: { name: company.companyName, address: company.companyAddress, contact: company.companyContact },
      business: { name: business?.name ?? "" },
      payment: {
        number: payment.number,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        method: payment.method,
        reference: payment.reference,
        paidOn: payment.paidOn,
        voidedAt: payment.voidedAt,
        voidReason: payment.voidReason,
      },
      period: period ?? null,
    });
    return { pdf: await renderReceipt(model), fileName: model.fileName };
  }
}
