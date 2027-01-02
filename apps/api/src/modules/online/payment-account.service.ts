import { Inject, Injectable } from "@nestjs/common";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import {
  PAYMENT_ACCOUNT_CHANGED_NOTICE_DAYS,
  PAYMENT_ACCOUNT_DELAY_HOURS,
  paymentAccountSchema,
  type PaymentAccountView,
  type PublicPaymentAccount,
} from "@bizora/contracts";
import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { Logger } from "pino";
import { ApiError } from "../../common/errors.js";
import type { TenantContext } from "../../common/tenant-context.js";
import { localDate } from "../../common/zoned-day.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { memberships, onlinePaymentAccounts, organizations, users } from "../../db/schema.js";
import { APP_ENV, DB, EMAIL, LOGGER } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import type { EmailPort } from "../email/email.port.js";
import { renderEmail } from "../email/templates.js";
import { plainText } from "../evidence/clean-receipt.js";
import { requireBusiness } from "../inventory/inventory-scope.js";

type Row = typeof onlinePaymentAccounts.$inferSelect;

/**
 * The shop's official payment account (ADR-142).
 *
 * Customers see it on the storefront before WhatsApp opens, and a link to it goes in their first message, so a stranger
 * who takes over the shop's WhatsApp line can't quietly send another account. Only the owner sets it, after "Confirm
 * it's you". The first account shows at once. Every change or removal after it waits 24 hours, during which the
 * owner can cancel it. The owners are emailed each time. Each step is a new row, never a rewrite.
 */
@Injectable()
export class PaymentAccountService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EMAIL) private readonly email: EmailPort,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async view(tenant: TenantContext): Promise<PaymentAccountView> {
    const business = await requireBusiness(this.db, tenant);
    return this.viewFor(this.db, tenant, business.id, business.timezone);
  }

  /** Sets the account, or starts a change that shows after 24 hours. Setting the account already shown cancels a waiting change. */
  async set(tenant: TenantContext, raw: unknown) {
    this.assertOwner(tenant);
    const input = paymentAccountSchema.parse(raw ?? {});
    const next = { bankName: plainText(input.bankName, 120), accountName: plainText(input.accountName, 160), accountNumber: input.accountNumber };
    if (next.bankName.length < 2 || next.accountName.length < 2) throw new ApiError("VALIDATION_FAILED", "Enter the bank's name and the name on the account.", 400);
    const business = await requireBusiness(this.db, tenant);
    const outcome = await this.db.transaction(async (tx) => {
      await this.lockShop(tx, tenant.tenantId, business.id);
      const { shown, waiting } = await this.state(tx, tenant.tenantId, business.id);
      const same = shown && !shown.removal && shown.bankName === next.bankName && shown.accountName === next.accountName && shown.accountNumber === next.accountNumber;
      if (same) {
        // Back to the account customers already see: nothing waits any more.
        if (waiting) await this.cancelRow(tx, waiting, tenant.userId);
        return { kind: waiting ? ("cancelled" as const) : ("unchanged" as const), row: shown };
      }
      if (waiting) await this.cancelRow(tx, waiting, tenant.userId);
      // The very first account shows at once; after that, every change waits, so a quiet switch can't happen.
      const first = !(await this.anyShownBefore(tx, tenant.tenantId, business.id));
      const showsFrom = first ? new Date() : new Date(Date.now() + PAYMENT_ACCOUNT_DELAY_HOURS * 3_600_000);
      const [row] = await tx
        .insert(onlinePaymentAccounts)
        .values({ tenantId: tenant.tenantId, businessId: business.id, ...next, showsFrom, setByUserId: tenant.userId, setAt: first ? showsFrom : new Date() })
        .returning();
      await this.audit.record(
        {
          tenantId: tenant.tenantId,
          actorUserId: tenant.userId,
          action: first ? "online.payment_account_set" : "online.payment_account_change_started",
          entityType: "online_payment_account",
          entityId: row!.id,
          correlationId: tenant.correlationId,
          businessId: business.id,
          metadata: { bankName: next.bankName, accountEnding: next.accountNumber.slice(-4), showsFrom: showsFrom.toISOString() },
        },
        tx,
      );
      return { kind: first ? ("set" as const) : ("started" as const), row: row! };
    });
    if (outcome.kind === "set" || outcome.kind === "started") await this.tellOwners(tenant, outcome.kind, outcome.row);
    if (outcome.kind === "cancelled") await this.tellOwners(tenant, "cancelled", outcome.row);
    return { outcome: outcome.kind, paymentAccount: await this.viewFor(this.db, tenant, business.id, business.timezone) };
  }

  /** Stops showing the account, after 24 hours, like a change. */
  async remove(tenant: TenantContext) {
    this.assertOwner(tenant);
    const business = await requireBusiness(this.db, tenant);
    const row = await this.db.transaction(async (tx) => {
      await this.lockShop(tx, tenant.tenantId, business.id);
      const { shown, waiting } = await this.state(tx, tenant.tenantId, business.id);
      if (!shown || shown.removal) throw new ApiError("CONFLICT", "No payment account shows on your shop.", 409);
      if (waiting) await this.cancelRow(tx, waiting, tenant.userId);
      const showsFrom = new Date(Date.now() + PAYMENT_ACCOUNT_DELAY_HOURS * 3_600_000);
      const [created] = await tx.insert(onlinePaymentAccounts).values({ tenantId: tenant.tenantId, businessId: business.id, removal: true, showsFrom, setByUserId: tenant.userId }).returning();
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.payment_account_removal_started", entityType: "online_payment_account", entityId: created!.id, correlationId: tenant.correlationId, businessId: business.id, metadata: { showsFrom: showsFrom.toISOString() } },
        tx,
      );
      return created!;
    });
    await this.tellOwners(tenant, "removal", row);
    return { paymentAccount: await this.viewFor(this.db, tenant, business.id, business.timezone) };
  }

  /** Cancels a change or removal still waiting. */
  async cancel(tenant: TenantContext) {
    this.assertOwner(tenant);
    const business = await requireBusiness(this.db, tenant);
    const row = await this.db.transaction(async (tx) => {
      await this.lockShop(tx, tenant.tenantId, business.id);
      const { waiting } = await this.state(tx, tenant.tenantId, business.id);
      if (!waiting) throw new ApiError("CONFLICT", "No change is waiting.", 409);
      await this.cancelRow(tx, waiting, tenant.userId);
      await this.audit.record(
        { tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "online.payment_account_change_cancelled", entityType: "online_payment_account", entityId: waiting.id, correlationId: tenant.correlationId, businessId: business.id, metadata: {} },
        tx,
      );
      return waiting;
    });
    await this.tellOwners(tenant, "cancelled", row);
    return { paymentAccount: await this.viewFor(this.db, tenant, business.id, business.timezone) };
  }

  /** What the storefront shows: the account in force now, and the day it changed if that was in the last 30 days. */
  async publicAccount(executor: DbExecutor, tenantId: string, businessId: string, timeZone: string): Promise<PublicPaymentAccount | null> {
    const { shown, previous } = await this.state(executor, tenantId, businessId);
    if (!shown || shown.removal) return null;
    const changed = previous && Date.now() - shown.showsFrom.getTime() < PAYMENT_ACCOUNT_CHANGED_NOTICE_DAYS * 86_400_000;
    return {
      bankName: shown.bankName!,
      accountName: shown.accountName!,
      accountNumber: shown.accountNumber!,
      since: localDate(shown.showsFrom, timeZone),
      changedOn: changed ? localDate(shown.showsFrom, timeZone) : null,
    };
  }

  private async viewFor(executor: DbExecutor, tenant: TenantContext, businessId: string, timeZone: string): Promise<PaymentAccountView> {
    const { shown, waiting } = await this.state(executor, tenant.tenantId, businessId);
    const names = await this.namesOf(executor, [shown?.setByUserId, waiting?.setByUserId]);
    const current = await this.publicAccount(executor, tenant.tenantId, businessId, timeZone);
    return {
      current: current && shown ? { ...current, setBy: names.get(shown.setByUserId) ?? null } : null,
      pending: waiting
        ? {
            bankName: waiting.bankName,
            accountName: waiting.accountName,
            accountNumber: waiting.accountNumber,
            removal: waiting.removal,
            showsFrom: waiting.showsFrom.toISOString(),
            setBy: names.get(waiting.setByUserId) ?? null,
            setAt: waiting.setAt.toISOString(),
          }
        : null,
      canChange: tenant.role === "OWNER",
    };
  }

  /** The row in force now, the one before it, and a change still waiting. */
  private async state(executor: DbExecutor, tenantId: string, businessId: string) {
    const now = new Date();
    const live = and(eq(onlinePaymentAccounts.tenantId, tenantId), eq(onlinePaymentAccounts.businessId, businessId), isNull(onlinePaymentAccounts.cancelledAt));
    const [shown, previous] = await executor.select().from(onlinePaymentAccounts).where(and(live, lte(onlinePaymentAccounts.showsFrom, now))).orderBy(desc(onlinePaymentAccounts.showsFrom)).limit(2);
    const [waiting] = await executor.select().from(onlinePaymentAccounts).where(and(live, gt(onlinePaymentAccounts.showsFrom, now))).orderBy(desc(onlinePaymentAccounts.setAt)).limit(1);
    return { shown: shown ?? null, previous: previous ?? null, waiting: waiting ?? null };
  }

  private async anyShownBefore(executor: DbExecutor, tenantId: string, businessId: string) {
    const [row] = await executor
      .select({ id: onlinePaymentAccounts.id })
      .from(onlinePaymentAccounts)
      .where(and(eq(onlinePaymentAccounts.tenantId, tenantId), eq(onlinePaymentAccounts.businessId, businessId), isNull(onlinePaymentAccounts.cancelledAt), lte(onlinePaymentAccounts.showsFrom, new Date())))
      .limit(1);
    return Boolean(row);
  }

  private async cancelRow(executor: DbExecutor, row: Row, userId: string) {
    await executor.update(onlinePaymentAccounts).set({ cancelledAt: new Date(), cancelledByUserId: userId }).where(eq(onlinePaymentAccounts.id, row.id));
  }

  /** Two changes at once for the same shop wait for each other. */
  private async lockShop(executor: DbExecutor, tenantId: string, businessId: string) {
    await executor.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`payment-account:${tenantId}:${businessId}`}))`);
  }

  private async namesOf(executor: DbExecutor, ids: (string | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    const map = new Map<string, string | null>();
    for (const id of wanted) {
      const [row] = await executor.select({ name: users.displayName }).from(users).where(eq(users.id, id)).limit(1);
      map.set(id, row?.name ?? null);
    }
    return map;
  }

  private assertOwner(tenant: TenantContext) {
    if (tenant.role !== "OWNER") throw new ApiError("FORBIDDEN", "Only the owner sets the account customers pay into.", 403);
  }

  /** Every owner hears of each step by email, so a change they didn't make is caught within the 24 hours. */
  private async tellOwners(tenant: TenantContext, kind: "set" | "started" | "removal" | "cancelled", row: Row) {
    try {
      const [org] = await this.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tenant.tenantId)).limit(1);
      const [actor] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, tenant.userId)).limit(1);
      const owners = await this.db
        .select({ email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.tenantId, tenant.tenantId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
      const shop = org?.name ?? "your shop";
      const who = actor?.name ?? "Someone";
      const account = row.removal ? null : `${row.bankName} · ${row.accountName} · ${row.accountNumber}`;
      const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(row.showsFrom) + " UTC";
      const text = {
        set: { subject: `Payment account set for ${shop}`, paragraphs: [`${who} set the account customers pay into on your Bukzora shop: ${account}.`, "Customers see it before they chat with you on WhatsApp."] },
        started: {
          subject: `Payment account changing for ${shop}`,
          paragraphs: [`${who} asked to change the account customers pay into to ${account}.`, `It shows on your shop from ${when}. Until then customers still see the old account.`],
        },
        removal: { subject: `Payment account being removed for ${shop}`, paragraphs: [`${who} asked to stop showing the account customers pay into.`, `It stops showing from ${when}.`] },
        cancelled: { subject: `Payment account change cancelled for ${shop}`, paragraphs: [`${who} cancelled the change to the account customers pay into. Customers keep seeing the account they see now.`] },
      }[kind];
      const paragraphs = kind === "cancelled" || kind === "set" ? text.paragraphs : [...text.paragraphs, "If this wasn't you or someone you trust, open Bukzora Online now and tap Cancel change, then change your password."];
      const rendered = renderEmail({ title: text.subject, paragraphs, actionLabel: "Open Bukzora Online", actionUrl: `${publicWebOrigin(this.env)}/app/online` });
      for (const owner of owners) if (owner.email) await this.email.send({ to: owner.email, subject: text.subject, kind: "payment_account", correlationId: tenant.correlationId, ...rendered });
    } catch (error) {
      this.logger.error({ tenantId: tenant.tenantId, err: error }, "payment account email was not sent");
    }
  }
}
