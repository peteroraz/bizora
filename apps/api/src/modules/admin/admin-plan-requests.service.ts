import { Inject, Injectable } from "@nestjs/common";
import { billingSettingsSchema, planRequestCloseSchema, uuidSchema } from "@bizora/contracts";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { adminStaff, billingSettings, memberships, organizations, planOffers, planRequests, plans, users } from "../../db/schema.js";
import { APP_ENV, DB, EMAIL } from "../../tokens.js";
import { planRequestEvent } from "../billing/plan-request-events.js";
import { PlanRequestService } from "../billing/plan-request.service.js";
import { dayText } from "../billing/payment-receipt.js";
import type { EmailPort } from "../email/email.port.js";
import { renderEmail } from "../email/templates.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { NotificationService } from "../notifications/notification.service.js";
import { AdminAuditService } from "./admin-audit.service.js";

type Actor = { staffId: string; staffEmail: string; ip: string | null };
const OPEN = ["open", "offered", "paid_claimed", "payment_recorded"] as const;
/** Waiting on Bukzora first: payments to check, upgrades to review, new requests, then offers sent. */
const ORDER = sql`CASE ${planRequests.status} WHEN 'paid_claimed' THEN 0 WHEN 'payment_recorded' THEN 1 WHEN 'open' THEN 2 WHEN 'offered' THEN 3 ELSE 4 END`;

/**
 * Upgrade requests and offers in the Admin portal (ADR-088), and Bukzora's own details for receipts and payment.
 * Finance and super admins answer; every step is in the Staff log; owners are told in the app, on their phone and by email.
 */
@Injectable()
export class AdminPlanRequestsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AdminAuditService) private readonly audit: AdminAuditService,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(PlanRequestService) private readonly requests: PlanRequestService,
    @Inject(EMAIL) private readonly email: EmailPort,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async list(which: "open" | "all") {
    const rows = await this.db
      .select({ request: planRequests, business: organizations.name, wanted: plans.name })
      .from(planRequests)
      .innerJoin(organizations, eq(organizations.id, planRequests.tenantId))
      .leftJoin(plans, eq(plans.code, planRequests.planCode))
      .where(which === "open" ? inArray(planRequests.status, [...OPEN]) : undefined)
      .orderBy(ORDER, desc(planRequests.updatedAt))
      .limit(200);
    const ids = rows.map((row) => row.request.id);
    const offers = ids.length
      ? await this.db
          .select({ offer: planOffers, by: adminStaff.name })
          .from(planOffers)
          .leftJoin(adminStaff, eq(adminStaff.id, planOffers.createdByStaffId))
          .where(and(inArray(planOffers.requestId, ids), isNull(planOffers.withdrawnAt)))
          .orderBy(desc(planOffers.createdAt))
      : [];
    const latest = new Map<string, (typeof offers)[number]>();
    for (const row of offers) if (!latest.has(row.offer.requestId)) latest.set(row.offer.requestId, row);
    return {
      items: rows.map(({ request, business, wanted }) => {
        const offer = latest.get(request.id);
        return {
          id: request.id,
          reference: `R-${request.number}`,
          tenantId: request.tenantId,
          business,
          status: request.status,
          wantedPlan: request.planName ?? wanted,
          months: request.months,
          priceMinor: request.priceMinor?.toString() ?? null,
          currency: request.currency,
          note: request.note,
          requestedBy: request.requestedByName,
          paidNote: request.paidNote,
          paidClaimedAt: request.paidClaimedAt?.toISOString() ?? null,
          closedReason: request.closedReason,
          createdAt: request.createdAt.toISOString(),
          updatedAt: request.updatedAt.toISOString(),
          offer: offer
            ? {
                planName: offer.offer.planName,
                months: offer.offer.months,
                currency: offer.offer.currency,
                priceMinor: offer.offer.priceMinor.toString(),
                listPriceMinor: offer.offer.listPriceMinor?.toString() ?? null,
                validUntil: offer.offer.validUntil,
                message: offer.offer.message,
                by: offer.by,
              }
            : null,
        };
      }),
    };
  }

  async close(requestId: string, raw: unknown, actor: Actor & { name: string }) {
    const { reason } = planRequestCloseSchema.parse(raw ?? {});
    const request = await this.open(requestId);
    // A recorded payment is reviewed: the upgrade is switched on, or rejected, which voids the payment (ADR-097).
    if (request.status === "payment_recorded") throw new ApiError("PAYMENT_RECORDED", "A payment is recorded on this request. Review the upgrade: switch the plan on, or reject it.", 409);
    await this.db.transaction(async (tx) => {
      await tx.update(planRequests).set({ status: "closed", closedReason: reason, closedByStaffId: actor.staffId, updatedAt: new Date() }).where(eq(planRequests.id, request.id));
      await planRequestEvent(tx, request, { kind: "staff", staffId: actor.staffId, name: actor.name }, "closed", { reason });
    });
    await this.log(actor, "billing.request_closed", request.tenantId, reason, { requestId: request.id });
    return this.list("open");
  }

  /** Called once a plan is switched on for a business: its open request is answered, and the owner is told. */
  async planStarted(tx: DbExecutor, tenantId: string, plan: { name: string; endsOn: string }) {
    await tx.update(planRequests).set({ status: "done", updatedAt: new Date() }).where(and(eq(planRequests.tenantId, tenantId), inArray(planRequests.status, [...OPEN])));
    await this.notifyOwners(tx, tenantId, "plan.started", { plan: plan.name, endsOn: dayText(plan.endsOn) });
  }

  async settings() {
    const row = await this.requests.settings();
    return {
      companyName: row.companyName,
      companyAddress: row.companyAddress,
      companyContact: row.companyContact,
      bankName: row.bankName,
      accountName: row.accountName,
      accountNumber: row.accountNumber,
      paymentNote: row.paymentNote,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async saveSettings(raw: unknown, actor: Actor) {
    const { reason, ...input } = billingSettingsSchema.parse(raw ?? {});
    const values = {
      companyName: input.companyName,
      companyAddress: input.companyAddress ?? null,
      companyContact: input.companyContact ?? null,
      bankName: input.bankName ?? null,
      accountName: input.accountName ?? null,
      accountNumber: input.accountNumber ?? null,
      paymentNote: input.paymentNote ?? null,
      updatedByStaffId: actor.staffId,
      updatedAt: new Date(),
    };
    await this.db.insert(billingSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: billingSettings.id, set: values });
    await this.log(actor, "billing.settings_changed", null, reason, { ...values, updatedAt: undefined, updatedByStaffId: undefined });
    return this.settings();
  }

  async receipt(tenantId: string, paymentId: string, actor: Actor) {
    const file = await this.requests.receipt(tenantId, paymentId, { allowVoided: true });
    await this.log(actor, "billing.receipt_downloaded", tenantId, null, { paymentId });
    return file;
  }

  private async open(requestId: string) {
    if (!uuidSchema.safeParse(requestId).success) throw new ApiError("NOT_FOUND", "Request was not found.", 404);
    const [request] = await this.db.select().from(planRequests).where(eq(planRequests.id, requestId)).limit(1);
    if (!request) throw new ApiError("NOT_FOUND", "Request was not found.", 404);
    if (!(OPEN as readonly string[]).includes(request.status)) throw new ApiError("REQUEST_CLOSED", "This request is already answered or closed.", 409);
    return request;
  }

  async notifyOwners(tx: DbExecutor, tenantId: string, kind: "plan.offer" | "plan.started" | "plan.sent_back" | "plan.payment_recorded", data: Record<string, string>) {
    const owners = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
    await this.notifications.notify(tx, tenantId, owners.map((row) => row.id), { kind, saleId: null, actorName: "Bukzora", data });
  }

  /** Email never blocks the step: the owner also sees it in the app and on their phone. */
  async emailOwners(tenantId: string, message: { subject: string; title: string; paragraphs: string[] }) {
    try {
      const owners = await this.db
        .select({ email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
      const rendered = renderEmail({ title: message.title, paragraphs: message.paragraphs, actionLabel: "See the offer", actionUrl: `${publicWebOrigin(this.env)}/app/settings?tab=plan` });
      for (const owner of owners) if (owner.email) await this.email.send({ to: owner.email, subject: message.subject, kind: "plan_offer", ...rendered });
    } catch {
      // Told in the app already.
    }
  }

  private async log(actor: Actor, action: string, tenantId: string | null, reason: string | null, metadata: Record<string, unknown>) {
    await this.audit.record({ staffId: actor.staffId, staffEmail: actor.staffEmail, action, targetType: tenantId ? "organization" : "billing", targetId: tenantId, tenantId, reason, metadata, ip: actor.ip });
  }
}
