import { Inject, Injectable } from "@nestjs/common";
import { PAID_FEATURES, planEvidenceSchema, planRequestSchema, planTermsAcceptSchema, uuidSchema } from "@bizora/contracts";
import { formatMoney } from "@bizora/money/format";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { billingPayments, billingSettings, billingTerms, organizations, planOffers, planPrices, planRequestEvidence, planRequests, plans, subscriptions, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { StaffInboxService, type StaffAlert } from "../staff-inbox/staff-inbox.service.js";
import { readPaymentProof } from "./payment-proof.js";
import { receiptModel, renderReceipt } from "./payment-receipt.js";
import { planRequestEvent, type PlanRequestActor } from "./plan-request-events.js";

const OPEN = ["open", "offered", "paid_claimed", "payment_recorded"] as const;

type Limits = { max_branches?: number; max_staff?: number; max_devices?: number; ai_daily_reads?: number; features?: Record<string, boolean> };

const money = (minor: bigint, currency = "NGN") => formatMoney(minor, currency, "en-NG");
const lengthText = (months: number) => `${months} ${months === 1 ? "month" : "months"}`;
const METHOD: Record<string, string> = { transfer: "Bank transfer", cash: "Cash", pos: "POS", other: "Other" };

/**
 * Asking Bukzora to upgrade or renew (ADR-088, ADR-097). The owner picks a plan and length and sees its price, which
 * stays with the request. Bukzora offers exactly that. The owner accepts Bukzora's payment conditions and refund policy,
 * then sees where to pay, and sends what they paid with a photo or PDF. Bukzora records the payment, and someone else
 * switches the plan on (ADR-087), which closes the request. Staff are told at each step that needs them.
 */
@Injectable()
export class PlanRequestService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(StaffInboxService) private readonly inbox: StaffInboxService,
  ) {}

  /** Paid plans an owner can ask for, what each allows, and its price for each length on sale. */
  async options() {
    const [rows, prices] = await Promise.all([
      this.db.select().from(plans).where(and(eq(plans.kind, "paid"), eq(plans.retired, false))).orderBy(asc(plans.name)),
      this.db.select().from(planPrices).orderBy(asc(planPrices.months)),
    ]);
    return {
      items: rows
        .map((plan) => {
          const limits = (plan.limits ?? {}) as Limits;
          return {
            code: plan.code,
            name: plan.name,
            description: plan.description,
            limits: { maxBranches: limits.max_branches ?? 0, maxStaff: limits.max_staff ?? 0, maxDevices: limits.max_devices ?? 0, aiDailyReads: limits.ai_daily_reads ?? 0 },
            features: Object.fromEntries(PAID_FEATURES.map((feature) => [feature, limits.features?.[feature] !== false])),
            prices: prices.filter((price) => price.planCode === plan.code).map((price) => ({ months: price.months, priceMinor: price.priceMinor.toString(), currency: price.currency })),
          };
        })
        // A plan with no price cannot be asked for: nobody has to type one in.
        .filter((plan) => plan.prices.length > 0),
    };
  }

  /** The business's open request, Bukzora's offer on it, the terms to accept, where to pay once accepted, and what was sent. */
  async current(tenantId: string) {
    const [request] = await this.db
      .select()
      .from(planRequests)
      .where(and(eq(planRequests.tenantId, tenantId), inArray(planRequests.status, [...OPEN])))
      .limit(1);
    if (!request) return { request: null, offer: null, terms: null, pay: null, evidence: null };
    const [offer] = await this.db
      .select()
      .from(planOffers)
      .where(and(eq(planOffers.requestId, request.id), isNull(planOffers.withdrawnAt)))
      .orderBy(desc(planOffers.createdAt))
      .limit(1);
    const [legacyName] = !request.planName && request.planCode ? await this.db.select({ name: plans.name }).from(plans).where(eq(plans.code, request.planCode)).limit(1) : [];
    const today = await this.entitlements.today(tenantId);
    const terms = offer?.termsVersion ? await this.terms(offer.termsVersion) : null;
    const accepted = Boolean(offer?.termsVersion && request.termsAcceptedAt && request.termsVersion === offer.termsVersion);
    const settings = offer && accepted ? await this.settings() : null;
    const [evidence] = await this.db
      .select({
        amountMinor: planRequestEvidence.amountMinor,
        currency: planRequestEvidence.currency,
        method: planRequestEvidence.method,
        paidOn: planRequestEvidence.paidOn,
        reference: planRequestEvidence.reference,
        note: planRequestEvidence.note,
        status: planRequestEvidence.status,
        submittedAt: planRequestEvidence.submittedAt,
      })
      .from(planRequestEvidence)
      .where(eq(planRequestEvidence.requestId, request.id))
      .orderBy(desc(planRequestEvidence.submittedAt))
      .limit(1);
    return {
      request: {
        id: request.id,
        reference: `R-${request.number}`,
        status: request.status,
        planName: request.planName ?? legacyName?.name ?? null,
        months: request.months,
        priceMinor: request.priceMinor?.toString() ?? null,
        currency: request.currency,
        note: request.note,
        sentBackReason: request.status === "offered" ? request.sentBackReason : null,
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
          }
        : null,
      terms: terms
        ? { version: terms.version, paymentConditions: terms.paymentConditions, refundPolicy: terms.refundPolicy, accepted, acceptedAt: accepted ? (request.termsAcceptedAt?.toISOString() ?? null) : null, acceptedBy: accepted ? request.termsAcceptedByName : null }
        : null,
      pay: settings ? { bankName: settings.bankName, accountName: settings.accountName, accountNumber: settings.accountNumber, note: settings.paymentNote, reference: `R-${request.number}` } : null,
      evidence: evidence
        ? { amountMinor: evidence.amountMinor.toString(), currency: evidence.currency, method: evidence.method, paidOn: evidence.paidOn, reference: evidence.reference, note: evidence.note, status: evidence.status, submittedAt: evidence.submittedAt.toISOString() }
        : null,
    };
  }

  async create(tenant: TenantContext, raw: unknown) {
    const input = planRequestSchema.parse(raw ?? {});
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, input.planCode)).limit(1);
    if (!plan || plan.kind !== "paid" || plan.retired) throw new ApiError("VALIDATION_FAILED", "Choose one of Bukzora's plans.", 400, [{ field: "planCode", message: "Unknown plan." }]);
    const [price] = await this.db.select().from(planPrices).where(and(eq(planPrices.planCode, plan.code), eq(planPrices.months, input.months))).limit(1);
    if (!price) throw new ApiError("VALIDATION_FAILED", `${plan.name} is not sold for ${lengthText(input.months)}. Choose another length.`, 400, [{ field: "months", message: "No price for this length." }]);
    const who = await this.owner(tenant);
    const business = await this.businessName(tenant.tenantId);
    let alert: StaffAlert | null = null;
    let told: { email: string }[] = [];
    try {
      await this.db.transaction(async (tx) => {
        const id = newId();
        const [saved] = await tx
          .insert(planRequests)
          .values({
            id,
            tenantId: tenant.tenantId,
            requestedByMembershipId: tenant.membershipId,
            requestedByName: who.name,
            planCode: plan.code,
            planName: plan.name,
            months: input.months,
            priceMinor: price.priceMinor,
            currency: price.currency,
            note: input.note || null,
          })
          .returning({ number: planRequests.number });
        await planRequestEvent(tx, { id, tenantId: tenant.tenantId }, who.actor, "requested", { data: { planCode: plan.code, months: input.months, priceMinor: price.priceMinor.toString() } });
        alert = {
          kind: "plan.request",
          title: `New upgrade request R-${saved?.number} from ${business}`,
          lines: [
            `${business} asks for ${plan.name}, ${lengthText(input.months)}, at ${money(price.priceMinor, price.currency)}.`,
            `Asked by ${who.name}.`,
            ...(input.note ? [`They wrote: "${input.note}"`] : []),
            "Open the request to make the offer.",
          ],
          link: `/upgrades/${id}`,
          actionLabel: "Open the request",
        };
        told = await this.inbox.tell("billing.manage", alert, tx);
      });
    } catch (error) {
      if (String((error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code) === "23505") {
        throw new ApiError("REQUEST_OPEN", "You already asked Bukzora. Wait for the answer here, or cancel that request first.", 409);
      }
      throw error;
    }
    if (alert) await this.inbox.emailStaff(told, alert);
    return this.current(tenant.tenantId);
  }

  /** The owner cancels a request Bukzora has not been paid for yet. */
  async cancel(tenant: TenantContext) {
    const request = await this.openRequest(tenant.tenantId);
    if (!request || !["open", "offered"].includes(request.status)) {
      throw new ApiError(request ? "PAYMENT_SENT" : "NOT_FOUND", request ? "You have sent Bukzora your payment, so this request can no longer be cancelled here. Tell Bukzora support." : "There is no request to cancel.", request ? 409 : 404);
    }
    const who = await this.owner(tenant);
    await this.db.transaction(async (tx) => {
      await tx.update(planRequests).set({ status: "cancelled", updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, who.actor, "cancelled");
    });
    return this.current(tenant.tenantId);
  }

  /** The owner accepts the payment conditions and refund policy shown with the offer, before seeing where to pay. */
  async acceptTerms(tenant: TenantContext, raw: unknown) {
    const input = planTermsAcceptSchema.parse(raw ?? {});
    const { request, offer } = await this.payable(tenant.tenantId);
    if (offer.termsVersion !== input.version) throw new ApiError("TERMS_CHANGED", "Bukzora's terms have changed since you opened this. Read them again before accepting.", 409);
    const who = await this.owner(tenant);
    await this.db.transaction(async (tx) => {
      await tx
        .update(planRequests)
        .set({ termsVersion: input.version, termsAcceptedAt: new Date(), termsAcceptedByMembershipId: tenant.membershipId, termsAcceptedByName: who.name, updatedAt: new Date() })
        .where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, who.actor, "terms_accepted", { data: { version: input.version } });
    });
    return this.current(tenant.tenantId);
  }

  /** What the owner paid, with a photo or PDF. Bukzora's finance staff are told to check it. */
  async sendPayment(tenant: TenantContext, raw: unknown) {
    const input = planEvidenceSchema.parse(raw ?? {});
    const { request, offer } = await this.payable(tenant.tenantId);
    if (!request.termsAcceptedAt || request.termsVersion !== offer.termsVersion) throw new ApiError("TERMS_NOT_ACCEPTED", "Accept Bukzora's payment conditions and refund policy first.", 409);
    const today = await this.entitlements.today(tenant.tenantId);
    if (input.paidOn > today) throw new ApiError("VALIDATION_FAILED", "The day you paid cannot be after today.", 400, [{ field: "paidOn", message: "After today." }]);
    const file = readPaymentProof(input.evidence, "evidence");
    const who = await this.owner(tenant);
    const business = await this.businessName(tenant.tenantId);
    const amount = BigInt(input.amountMinor);
    const gap = amount - offer.priceMinor;
    const alert: StaffAlert = {
      kind: "plan.payment",
      title: `Payment to check: R-${request.number} from ${business}`,
      lines: [
        `${business} says they paid ${money(amount, offer.currency)} by ${METHOD[input.method]?.toLowerCase() ?? input.method} on ${input.paidOn}${input.reference ? `, reference ${input.reference}` : ""}.`,
        `The offer was ${offer.planName}, ${lengthText(offer.months)}, at ${money(offer.priceMinor, offer.currency)}.${gap < 0n ? ` That is ${money(-gap, offer.currency)} short.` : gap > 0n ? ` That is ${money(gap, offer.currency)} more.` : ""}`,
        `Sent by ${who.name}, with ${file.type === "application/pdf" ? "a PDF" : "a photo"} of the payment.`,
        "Open the request to see the evidence and record the payment.",
      ],
      link: `/upgrades/${request.id}`,
      actionLabel: "Check the payment",
    };
    let told: { email: string }[] = [];
    await this.db.transaction(async (tx) => {
      await tx.insert(planRequestEvidence).values({
        id: newId(),
        requestId: request.id,
        tenantId: tenant.tenantId,
        amountMinor: amount,
        currency: offer.currency,
        method: input.method,
        paidOn: input.paidOn,
        reference: input.reference || null,
        note: input.note || null,
        file: file.data,
        fileType: file.type,
        submittedByMembershipId: tenant.membershipId,
        submittedByName: who.name,
      });
      await tx.update(planRequests).set({ status: "paid_claimed", paidClaimedAt: new Date(), sentBackReason: null, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, who.actor, "payment_sent", { data: { amountMinor: input.amountMinor, method: input.method, paidOn: input.paidOn, reference: input.reference ?? null } });
      told = await this.inbox.tell("billing.manage", alert, tx);
    });
    await this.inbox.emailStaff(told, alert);
    return this.current(tenant.tenantId);
  }

  /** The offer ended before the owner paid: they ask Bukzora for a new one, for the same request. */
  async askNewOffer(tenant: TenantContext) {
    const request = await this.openRequest(tenant.tenantId);
    const offer = request ? await this.latestOffer(request.id) : null;
    if (!request || request.status !== "offered" || !offer) throw new ApiError("NO_OFFER", "There is no offer to renew.", 409);
    if (offer.validUntil >= (await this.entitlements.today(tenant.tenantId))) throw new ApiError("OFFER_VALID", "Your offer is still valid. Pay it before it ends.", 409);
    const who = await this.owner(tenant);
    const business = await this.businessName(tenant.tenantId);
    const alert: StaffAlert = {
      kind: "plan.request",
      title: `New offer asked: R-${request.number} from ${business}`,
      lines: [`${business}'s offer for ${offer.planName}, ${lengthText(offer.months)}, ended before they paid. They ask for a new one.`, "Open the request to make the offer again."],
      link: `/upgrades/${request.id}`,
      actionLabel: "Open the request",
    };
    let told: { email: string }[] = [];
    await this.db.transaction(async (tx) => {
      await tx.update(planOffers).set({ withdrawnAt: new Date() }).where(eq(planOffers.id, offer.id));
      await tx.update(planRequests).set({ status: "open", termsVersion: null, termsAcceptedAt: null, termsAcceptedByMembershipId: null, termsAcceptedByName: null, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, who.actor, "new_offer_asked");
      told = await this.inbox.tell("billing.manage", alert, tx);
    });
    await this.inbox.emailStaff(told, alert);
    return this.current(tenant.tenantId);
  }

  async settings() {
    const [row] = await this.db.select().from(billingSettings).where(eq(billingSettings.id, 1)).limit(1);
    return row ?? { companyName: "Bukzora", companyAddress: null, companyContact: null, bankName: null, accountName: null, accountNumber: null, paymentNote: null, updatedAt: new Date(0), updatedByStaffId: null, id: 1 };
  }

  /** One version of Bukzora's terms, or the newest. */
  async terms(version?: number) {
    const [row] = version
      ? await this.db.select().from(billingTerms).where(eq(billingTerms.version, version)).limit(1)
      : await this.db.select().from(billingTerms).orderBy(desc(billingTerms.version)).limit(1);
    return row ?? null;
  }

  /** The receipt PDF for one payment. Owners get receipts for payments that stand; Bukzora staff also for void ones. */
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

  private async openRequest(tenantId: string) {
    const [request] = await this.db
      .select()
      .from(planRequests)
      .where(and(eq(planRequests.tenantId, tenantId), inArray(planRequests.status, [...OPEN])))
      .limit(1);
    return request ?? null;
  }

  private async latestOffer(requestId: string) {
    const [offer] = await this.db
      .select()
      .from(planOffers)
      .where(and(eq(planOffers.requestId, requestId), isNull(planOffers.withdrawnAt)))
      .orderBy(desc(planOffers.createdAt))
      .limit(1);
    return offer ?? null;
  }

  /** The request and its offer, when the owner can act on the offer: sent, still valid, and not yet paid. */
  private async payable(tenantId: string) {
    const request = await this.openRequest(tenantId);
    const offer = request ? await this.latestOffer(request.id) : null;
    if (!request || !offer) throw new ApiError("NO_OFFER", "Bukzora has not sent you an offer yet.", 409);
    if (request.status !== "offered") throw new ApiError("PAYMENT_SENT", "Bukzora already has your payment to check.", 409);
    if (offer.validUntil < (await this.entitlements.today(tenantId))) throw new ApiError("OFFER_EXPIRED", `This offer ended on ${offer.validUntil}. Ask Bukzora for a new one before you pay.`, 409);
    if (!offer.termsVersion) throw new ApiError("NO_TERMS", "This offer has no terms to accept. Ask Bukzora for a new offer.", 409);
    return { request, offer };
  }

  private async owner(tenant: TenantContext): Promise<{ name: string; actor: PlanRequestActor }> {
    const [user] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, tenant.userId)).limit(1);
    const name = user?.name ?? "Owner";
    return { name, actor: { kind: "owner", membershipId: tenant.membershipId, name } };
  }

  private async businessName(tenantId: string) {
    const [row] = await this.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tenantId)).limit(1);
    return row?.name ?? "A business";
  }
}

