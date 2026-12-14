import { Inject, Injectable } from "@nestjs/common";
import { PLAN_OFFER_DAYS, adminCan, billingTermsSchema, planReasonSchema, planRecordSchema, uuidSchema, type AdminRole } from "@bizora/contracts";
import { formatMoney } from "@bizora/money/format";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { adminStaff, billingPayments, billingTerms, memberships, organizations, planOffers, planRequestEvents, planRequestEvidence, planRequests, plans, users } from "../../db/schema.js";
import { DB } from "../../tokens.js";
import { dayText } from "../billing/payment-receipt.js";
import { planRequestEvent, type PlanRequestActor } from "../billing/plan-request-events.js";
import { PlanRequestService } from "../billing/plan-request.service.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { AdminBillingService } from "./admin-billing.service.js";
import { AdminPlanRequestsService } from "./admin-plan-requests.service.js";

export type UpgradeActor = { staffId: string; staffEmail: string; name: string; roles: readonly AdminRole[]; ip: string | null };

const money = (minor: bigint, currency = "NGN") => formatMoney(minor, currency, "en-NG");
const lengthText = (months: number) => `${months} ${months === 1 ? "month" : "months"}`;

/**
 * An upgrade request in the Admin portal (ADR-097). Staff see everything the owner asked and sent, and the business,
 * but change none of it. They make the offer the owner asked for, send a payment back with a reason, record a
 * payment from what the owner sent, and switch the plan on, or reject it, after a review. The one who switches it on
 * is not the one who recorded the payment, unless a super admin does both, which the timeline shows. Super admins
 * and auditors see the timeline.
 */
@Injectable()
export class AdminUpgradesService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(PlanRequestService) private readonly owners: PlanRequestService,
    @Inject(AdminPlanRequestsService) private readonly requests: AdminPlanRequestsService,
    @Inject(AdminBillingService) private readonly billing: AdminBillingService,
  ) {}

  /** Everything about one request, what this staff member may do with it, and (for auditors) its timeline. */
  async detail(requestId: string, actor: UpgradeActor) {
    const request = await this.find(requestId);
    // The first time each staff member opens a request is on its timeline.
    const [seen] = await this.db
      .select({ id: planRequestEvents.id })
      .from(planRequestEvents)
      .where(and(eq(planRequestEvents.requestId, request.id), eq(planRequestEvents.action, "opened"), eq(planRequestEvents.actorStaffId, actor.staffId)))
      .limit(1);
    if (!seen) await planRequestEvent(this.db, request, this.staff(actor), "opened");

    const [business] = await this.db.select().from(organizations).where(eq(organizations.id, request.tenantId)).limit(1);
    const [owner] = await this.db
      .select({ name: users.displayName, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.tenantId, request.tenantId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    const [planNow, usage] = await Promise.all([this.entitlements.plan(request.tenantId), this.entitlements.usage(request.tenantId)]);
    const [offer] = await this.db
      .select({ offer: planOffers, by: adminStaff.name })
      .from(planOffers)
      .leftJoin(adminStaff, eq(adminStaff.id, planOffers.createdByStaffId))
      .where(and(eq(planOffers.requestId, request.id), isNull(planOffers.withdrawnAt)))
      .orderBy(desc(planOffers.createdAt))
      .limit(1);
    const evidence = await this.db
      .select({
        id: planRequestEvidence.id,
        amountMinor: planRequestEvidence.amountMinor,
        currency: planRequestEvidence.currency,
        method: planRequestEvidence.method,
        paidOn: planRequestEvidence.paidOn,
        reference: planRequestEvidence.reference,
        note: planRequestEvidence.note,
        fileType: planRequestEvidence.fileType,
        submittedByName: planRequestEvidence.submittedByName,
        submittedAt: planRequestEvidence.submittedAt,
        status: planRequestEvidence.status,
      })
      .from(planRequestEvidence)
      .where(eq(planRequestEvidence.requestId, request.id))
      .orderBy(desc(planRequestEvidence.submittedAt));
    const [payment] = request.paymentId ? await this.db.select().from(billingPayments).where(eq(billingPayments.id, request.paymentId)).limit(1) : [];
    const names = new Map((await this.db.select({ id: adminStaff.id, name: adminStaff.name }).from(adminStaff)).map((row) => [row.id, row.name]));
    const today = await this.entitlements.today(request.tenantId);
    const canAct = adminCan(actor.roles, "billing.manage");
    const canAudit = adminCan(actor.roles, "upgrades.audit");
    const latest = evidence[0] ?? null;
    const price = offer?.offer.priceMinor ?? request.priceMinor;
    const sameAsRecorder = request.recordedByStaffId === actor.staffId;
    const superAdmin = actor.roles.includes("super_admin");
    const timeline = canAudit
      ? (await this.db.select().from(planRequestEvents).where(eq(planRequestEvents.requestId, request.id)).orderBy(asc(planRequestEvents.createdAt))).map((row) => ({
          action: row.action,
          by: row.actorName,
          byKind: row.actorKind,
          reason: row.reason,
          data: row.data,
          at: row.createdAt.toISOString(),
        }))
      : null;
    return {
      request: {
        id: request.id,
        reference: `R-${request.number}`,
        status: request.status,
        planCode: request.planCode,
        planName: request.planName,
        months: request.months,
        priceMinor: request.priceMinor?.toString() ?? null,
        currency: request.currency,
        note: request.note,
        requestedBy: request.requestedByName,
        createdAt: request.createdAt.toISOString(),
        sentBackReason: request.sentBackReason,
        closedReason: request.closedReason,
        termsVersion: request.termsVersion,
        termsAcceptedAt: request.termsAcceptedAt?.toISOString() ?? null,
        termsAcceptedBy: request.termsAcceptedByName,
        recordedBy: request.recordedByStaffId ? (names.get(request.recordedByStaffId) ?? null) : null,
        recordedAt: request.recordedAt?.toISOString() ?? null,
        confirmedBy: request.confirmedByStaffId ? (names.get(request.confirmedByStaffId) ?? null) : null,
        confirmedAt: request.confirmedAt?.toISOString() ?? null,
      },
      business: {
        id: request.tenantId,
        name: business?.name ?? "",
        createdAt: business?.createdAt.toISOString() ?? null,
        owner: owner ? { name: owner.name, email: owner.email } : null,
        plan: { name: planNow.name, endsOn: planNow.endsOn },
        usage,
      },
      offer: offer
        ? {
            planName: offer.offer.planName,
            months: offer.offer.months,
            priceMinor: offer.offer.priceMinor.toString(),
            currency: offer.offer.currency,
            validUntil: offer.offer.validUntil,
            expired: offer.offer.validUntil < today,
            termsVersion: offer.offer.termsVersion,
            by: offer.by,
            at: offer.offer.createdAt.toISOString(),
          }
        : null,
      evidence: evidence.map((row) => ({
        id: row.id,
        amountMinor: row.amountMinor.toString(),
        currency: row.currency,
        method: row.method,
        paidOn: row.paidOn,
        reference: row.reference,
        note: row.note,
        fileType: row.fileType,
        submittedBy: row.submittedByName,
        submittedAt: row.submittedAt.toISOString(),
        status: row.status,
        // Paid against the offer: short, exact or more.
        againstOffer: price ? (row.amountMinor - price).toString() : null,
      })),
      payment: payment ? { id: payment.id, number: payment.number, amountMinor: payment.amountMinor.toString(), method: payment.method, paidOn: payment.paidOn, reference: payment.reference, voided: payment.voidedAt !== null } : null,
      // What this person can do now. The server checks each again when it is done.
      can: {
        offer: canAct && request.status === "open" && Boolean(request.planCode && request.months && request.priceMinor),
        sendBack: canAct && request.status === "paid_claimed" && latest?.status === "waiting",
        record: canAct && request.status === "paid_claimed" && latest?.status === "waiting" && Boolean(price) && latest.amountMinor >= (price ?? 0n),
        confirm: canAct && request.status === "payment_recorded" && (!sameAsRecorder || superAdmin),
        close: canAct && ["open", "offered", "paid_claimed"].includes(request.status),
      },
      // Why "Upgrade plan" is not offered to the one who recorded the payment.
      twoPeople: request.status === "payment_recorded" && sameAsRecorder ? (superAdmin ? "super_admin_may" : "someone_else") : null,
      timeline,
    };
  }

  /** Bukzora's offer: exactly the plan, length and price the owner asked for, valid 7 days, with the current terms. */
  async offer(requestId: string, actor: UpgradeActor) {
    const request = await this.find(requestId);
    if (request.status !== "open") throw new ApiError("NOT_OPEN", "An offer can only be made for a new request.", 409);
    if (!request.planCode || !request.months || !request.priceMinor || !request.planName) {
      throw new ApiError("NO_PRICE", "This request was made before prices were shown and has no price. Close it with a reason; the owner can ask again.", 409);
    }
    const [plan] = await this.db.select().from(plans).where(eq(plans.code, request.planCode)).limit(1);
    if (!plan || plan.kind !== "paid" || plan.retired) throw new ApiError("PLAN_RETIRED", "This plan is no longer sold. Close the request with a reason; the owner can ask for another plan.", 409);
    const terms = await this.owners.terms();
    if (!terms) throw new ApiError("NO_TERMS", "Bukzora's payment conditions and refund policy are not set. A super admin sets them in Upgrades › Terms.", 409);
    const settings = await this.owners.settings();
    if (!settings.bankName || !settings.accountNumber) throw new ApiError("NO_BANK", "Bukzora's bank details are not set. Add them in Upgrades › Bukzora's details first.", 409);
    const today = await this.entitlements.today(request.tenantId);
    const validUntil = new Date(Date.parse(`${today}T00:00:00Z`) + PLAN_OFFER_DAYS * 86_400_000).toISOString().slice(0, 10);
    const offerId = newId();
    await this.db.transaction(async (tx) => {
      await tx.update(planOffers).set({ withdrawnAt: new Date() }).where(and(eq(planOffers.requestId, request.id), isNull(planOffers.withdrawnAt)));
      await tx.insert(planOffers).values({
        id: offerId,
        requestId: request.id,
        tenantId: request.tenantId,
        planCode: request.planCode as string,
        planName: request.planName as string,
        months: request.months as number,
        currency: request.currency,
        priceMinor: request.priceMinor as bigint,
        listPriceMinor: request.priceMinor,
        validUntil,
        termsVersion: terms.version,
        createdByStaffId: actor.staffId,
      });
      await tx
        .update(planRequests)
        .set({ status: "offered", sentBackReason: null, termsVersion: null, termsAcceptedAt: null, termsAcceptedByMembershipId: null, termsAcceptedByName: null, updatedAt: new Date() })
        .where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, this.staff(actor), "offer_sent", { data: { offerId, priceMinor: (request.priceMinor as bigint).toString(), validUntil, termsVersion: terms.version } });
      await this.requests.notifyOwners(tx, request.tenantId, "plan.offer", { plan: request.planName as string, reference: `R-${request.number}` });
    });
    await this.log(actor, "billing.offer_sent", request, null, { offerId, plan: request.planCode, months: request.months, priceMinor: (request.priceMinor as bigint).toString(), validUntil, termsVersion: terms.version });
    await this.requests.emailOwners(request.tenantId, {
      subject: `Your Bukzora offer: ${request.planName}, ${lengthText(request.months as number)}`,
      title: `Bukzora's offer for request R-${request.number}`,
      paragraphs: [
        `${request.planName}, ${lengthText(request.months as number)}: ${money(request.priceMinor as bigint, request.currency)}. This offer is valid until ${dayText(validUntil)}.`,
        "Open Settings › Plan in Bukzora to read and accept the payment conditions and refund policy. You will then see where to pay, and can send Bukzora what you paid.",
      ],
    });
    return this.detail(request.id, actor);
  }

  /** What the owner sent does not add up: it goes back to them with the reason, to send again. */
  async sendBack(requestId: string, raw: unknown, actor: UpgradeActor) {
    const { reason } = planReasonSchema.parse(raw ?? {});
    const request = await this.find(requestId);
    const evidence = await this.waitingEvidence(request);
    await this.db.transaction(async (tx) => {
      await tx.update(planRequestEvidence).set({ status: "sent_back" }).where(eq(planRequestEvidence.id, evidence.id));
      await tx.update(planRequests).set({ status: "offered", sentBackReason: reason, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, this.staff(actor), "sent_back", { reason, data: { evidenceId: evidence.id } });
      await this.requests.notifyOwners(tx, request.tenantId, "plan.sent_back", { reference: `R-${request.number}`, reason });
    });
    await this.log(actor, "billing.payment_sent_back", request, reason, { evidenceId: evidence.id });
    await this.requests.emailOwners(request.tenantId, {
      subject: `Bukzora needs more about your payment for R-${request.number}`,
      title: `Your payment for R-${request.number}`,
      paragraphs: [`Bukzora could not confirm your payment yet: ${reason}`, "Open Settings › Plan in Bukzora to send it again."],
    });
    return this.detail(request.id, actor);
  }

  /** Records the payment exactly as the owner sent it, once staff have seen the money in Bukzora's account. */
  async record(requestId: string, raw: unknown, actor: UpgradeActor) {
    planRecordSchema.parse(raw ?? {});
    const request = await this.find(requestId);
    const evidence = await this.waitingEvidence(request);
    const [offer] = await this.db.select().from(planOffers).where(and(eq(planOffers.requestId, request.id), isNull(planOffers.withdrawnAt))).orderBy(desc(planOffers.createdAt)).limit(1);
    if (!offer) throw new ApiError("NO_OFFER", "This request has no offer.", 409);
    if (evidence.amountMinor < offer.priceMinor) {
      throw new ApiError("SHORT", `The owner paid ${money(offer.priceMinor - evidence.amountMinor, offer.currency)} less than the offer. Send it back, saying what is missing.`, 409);
    }
    const paymentId = newId();
    await this.db.transaction(async (tx) => {
      // Two staff cannot record the same payment twice.
      await tx.execute(sql`SELECT id FROM plan_requests WHERE id = ${request.id} FOR UPDATE`);
      const [now] = await tx.select({ status: planRequests.status }).from(planRequests).where(eq(planRequests.id, request.id)).limit(1);
      if (now?.status !== "paid_claimed") throw new ApiError("CHANGED", "Someone else has just acted on this request. Open it again.", 409);
      await tx.insert(billingPayments).values({
        id: paymentId,
        tenantId: request.tenantId,
        amountMinor: evidence.amountMinor,
        currency: evidence.currency,
        method: evidence.method,
        reference: evidence.reference ?? `R-${request.number}`,
        paidOn: evidence.paidOn,
        note: `Upgrade request R-${request.number}${evidence.note ? `: ${evidence.note}` : ""}`.slice(0, 300),
        proof: evidence.file,
        proofType: evidence.fileType,
        recordedByStaffId: actor.staffId,
      });
      await tx.update(planRequestEvidence).set({ status: "recorded", paymentId }).where(eq(planRequestEvidence.id, evidence.id));
      await tx.update(planRequests).set({ status: "payment_recorded", paymentId, recordedByStaffId: actor.staffId, recordedAt: new Date(), updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, this.staff(actor), "payment_recorded", { data: { paymentId, amountMinor: evidence.amountMinor.toString(), method: evidence.method, paidOn: evidence.paidOn } });
      await this.requests.notifyOwners(tx, request.tenantId, "plan.payment_recorded", { reference: `R-${request.number}`, amount: money(evidence.amountMinor, evidence.currency) });
    });
    await this.log(actor, "billing.payment_recorded", request, null, { paymentId, amountMinor: evidence.amountMinor.toString(), currency: evidence.currency, method: evidence.method, paidOn: evidence.paidOn, evidenceId: evidence.id });
    return this.detail(request.id, actor);
  }

  /** After reviewing the whole request: switch the plan on. Someone other than the recorder, unless a super admin. */
  async confirm(requestId: string, actor: UpgradeActor) {
    const request = await this.find(requestId);
    const same = this.checkSecondPerson(request, actor);
    if (!request.paymentId || !request.planCode || !request.months) throw new ApiError("NO_PAYMENT", "There is no recorded payment to switch the plan on with.", 409);
    const started = await this.billing.startSubscription(
      request.tenantId,
      { source: "payment", planCode: request.planCode, months: request.months, paymentId: request.paymentId, start: "after_current", reason: `Upgrade request R-${request.number}` },
      { staffId: actor.staffId, staffEmail: actor.staffEmail, ip: actor.ip },
    );
    await this.db.transaction(async (tx) => {
      await tx.update(planRequests).set({ confirmedByStaffId: actor.staffId, confirmedAt: new Date(), subscriptionId: started.subscriptionId, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, this.staff(actor), "upgrade_confirmed", { data: { subscriptionId: started.subscriptionId, sameAsRecorder: same } });
    });
    return this.detail(request.id, actor);
  }

  /** After reviewing: not right. The recorded payment is voided and the request goes back to payment review. */
  async reject(requestId: string, raw: unknown, actor: UpgradeActor) {
    const { reason } = planReasonSchema.parse(raw ?? {});
    const request = await this.find(requestId);
    const same = this.checkSecondPerson(request, actor);
    if (!request.paymentId) throw new ApiError("NO_PAYMENT", "There is no recorded payment to reject.", 409);
    await this.billing.voidPayment(request.tenantId, request.paymentId, { reason: `Upgrade R-${request.number} rejected: ${reason}`.slice(0, 300) }, { staffId: actor.staffId, staffEmail: actor.staffEmail, ip: actor.ip });
    await this.db.transaction(async (tx) => {
      await tx.update(planRequestEvidence).set({ status: "waiting", paymentId: null }).where(and(eq(planRequestEvidence.requestId, request.id), eq(planRequestEvidence.paymentId, request.paymentId as string)));
      await tx.update(planRequests).set({ status: "paid_claimed", paymentId: null, recordedByStaffId: null, recordedAt: null, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, this.staff(actor), "upgrade_rejected", { reason, data: { voidedPaymentId: request.paymentId, sameAsRecorder: same } });
    });
    await this.log(actor, "billing.upgrade_rejected", request, reason, { paymentId: request.paymentId });
    return this.detail(request.id, actor);
  }

  /** The photo or PDF the owner sent. Each look is in the Staff log and on the request's timeline. */
  async evidenceFile(requestId: string, evidenceId: string, actor: UpgradeActor) {
    const request = await this.find(requestId);
    if (!uuidSchema.safeParse(evidenceId).success) throw new ApiError("NOT_FOUND", "Evidence was not found.", 404);
    const [row] = await this.db
      .select({ file: planRequestEvidence.file, type: planRequestEvidence.fileType })
      .from(planRequestEvidence)
      .where(and(eq(planRequestEvidence.id, evidenceId), eq(planRequestEvidence.requestId, request.id)))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Evidence was not found.", 404);
    await planRequestEvent(this.db, request, this.staff(actor), "evidence_viewed", { data: { evidenceId } });
    await this.log(actor, "billing.evidence_viewed", request, null, { evidenceId });
    return { data: Buffer.from(row.file), type: row.type };
  }

  /** Bukzora's payment conditions and refund policy, newest first. */
  async terms() {
    const rows = await this.db.select({ terms: billingTerms, by: adminStaff.name }).from(billingTerms).leftJoin(adminStaff, eq(adminStaff.id, billingTerms.createdByStaffId)).orderBy(desc(billingTerms.version));
    return {
      items: rows.map(({ terms, by }) => ({ version: terms.version, paymentConditions: terms.paymentConditions, refundPolicy: terms.refundPolicy, reason: terms.reason, by, at: terms.createdAt.toISOString() })),
    };
  }

  /** A new version of the terms. Offers already sent keep the version they were sent with. */
  async saveTerms(raw: unknown, actor: UpgradeActor) {
    const input = billingTermsSchema.parse(raw ?? {});
    const version = await this.db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE billing_terms IN EXCLUSIVE MODE`);
      const [last] = await tx.select({ version: billingTerms.version }).from(billingTerms).orderBy(desc(billingTerms.version)).limit(1);
      const next = (last?.version ?? 0) + 1;
      await tx.insert(billingTerms).values({ version: next, paymentConditions: input.paymentConditions, refundPolicy: input.refundPolicy, reason: input.reason, createdByStaffId: actor.staffId });
      return next;
    });
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action: "billing.terms_changed", targetType: "billing", targetId: null, tenantId: null, reason: input.reason, metadata: { version }, ip: actor.ip });
    return this.terms();
  }

  /** Confirming or rejecting is the second check. Returns whether the same person recorded the payment (super admin). */
  private checkSecondPerson(request: typeof planRequests.$inferSelect, actor: UpgradeActor) {
    if (request.status !== "payment_recorded") throw new ApiError("NOT_RECORDED", "Record the payment before reviewing the upgrade.", 409);
    const same = request.recordedByStaffId === actor.staffId;
    if (same && !actor.roles.includes("super_admin")) {
      throw new ApiError("SECOND_PERSON", "You recorded this payment, so someone else must review and switch the plan on.", 403);
    }
    return same;
  }

  private async waitingEvidence(request: typeof planRequests.$inferSelect) {
    if (request.status !== "paid_claimed") throw new ApiError("NO_PAYMENT_SENT", "The owner has not sent a payment to check.", 409);
    const [evidence] = await this.db.select().from(planRequestEvidence).where(eq(planRequestEvidence.requestId, request.id)).orderBy(desc(planRequestEvidence.submittedAt)).limit(1);
    if (!evidence || evidence.status !== "waiting") throw new ApiError("NO_PAYMENT_SENT", "The owner has not sent a payment to check.", 409);
    return evidence;
  }

  private async find(requestId: string) {
    if (!uuidSchema.safeParse(requestId).success) throw new ApiError("NOT_FOUND", "Request was not found.", 404);
    const [request] = await this.db.select().from(planRequests).where(eq(planRequests.id, requestId)).limit(1);
    if (!request) throw new ApiError("NOT_FOUND", "Request was not found.", 404);
    return request;
  }

  private staff(actor: UpgradeActor): PlanRequestActor {
    return { kind: "staff", staffId: actor.staffId, name: actor.name };
  }

  private async log(actor: UpgradeActor, action: string, request: { id: string; tenantId: string }, reason: string | null, metadata: Record<string, unknown>) {
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action, targetType: "organization", targetId: request.tenantId, tenantId: request.tenantId, reason, metadata: { requestId: request.id, ...metadata }, ip: actor.ip });
  }
}
