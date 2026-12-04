import { Inject, Injectable } from "@nestjs/common";
import { type PushPayload, notificationHref, notificationTextKey, planNoticeValues, pushSubscriptionSchema, pushUnsubscribeSchema } from "@bizora/contracts";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Logger } from "pino";
import { newId } from "../../common/ids.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase } from "../../db/database.js";
import { memberships, organizations, pushSubscriptions, sales } from "../../db/schema.js";
import { DB, LOGGER, PUSH } from "../../tokens.js";
import type { PushSender } from "./push.sender.js";

/** Phones per person per business. Turning alerts on from an 11th phone drops the one set up longest ago. */
const PHONES_PER_PERSON = 10;
/** Notifications alerted per drain. Others wait for the next request. */
const BATCH = 20;
/** An alert this late is no use; the in-app list still has the notification. */
const TOO_LATE = "1 hour";

type Due = { id: string; tenant_id: string; membership_id: string; kind: string; sale_id: string | null; actor_name: string | null; data: Record<string, unknown> | string | null };

const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[];

/**
 * Phone alerts (ADR-083). Every in-app notification is also sent to the phones its person turned alerts on for.
 * Notifications are written inside each action's transaction; the alerts go after it is saved, from `drain`, which
 * runs at the end of requests (see PushInterceptor). Cloud Run gives no CPU between requests, so there is no timer.
 */
@Injectable()
export class PushService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(PUSH) private readonly sender: PushSender,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  publicKey() {
    return this.sender.publicKey;
  }

  /** Turns alerts on for this phone, for the person and business it is signed in to now. */
  async subscribe(tenant: TenantContext, raw: unknown) {
    const input = pushSubscriptionSchema.parse(raw ?? {});
    const values = { tenantId: tenant.tenantId, membershipId: tenant.membershipId, userId: tenant.userId, p256dh: input.keys.p256dh, auth: input.keys.auth };
    await this.db.transaction(async (tx) => {
      await tx
        .insert(pushSubscriptions)
        .values({ id: newId(), endpoint: input.endpoint, ...values })
        .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { ...values, createdAt: new Date() } });
      const mine = await tx
        .select({ id: pushSubscriptions.id })
        .from(pushSubscriptions)
        .where(and(eq(pushSubscriptions.tenantId, tenant.tenantId), eq(pushSubscriptions.membershipId, tenant.membershipId)))
        .orderBy(asc(pushSubscriptions.createdAt));
      const extra = mine.slice(0, Math.max(0, mine.length - PHONES_PER_PERSON)).map((row) => row.id);
      if (extra.length > 0) await tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.tenantId, tenant.tenantId), inArray(pushSubscriptions.id, extra)));
    });
    return { on: true };
  }

  /** Turns alerts off for this phone. Only the person it belongs to can. */
  async unsubscribe(tenant: TenantContext, raw: unknown) {
    const input = pushUnsubscribeSchema.parse(raw ?? {});
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, input.endpoint), eq(pushSubscriptions.userId, tenant.userId)));
    return { on: false };
  }

  /**
   * Sends the alerts for notifications saved since the last drain. Each notification is claimed once (so two
   * requests never send the same one) and marked handled whether or not anyone has alerts on. Never throws.
   */
  async drain() {
    try {
      if (!this.sender.publicKey) {
        await this.db.execute(sql`UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL`);
        return 0;
      }
      await this.db.execute(sql`UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL AND created_at < now() - ${TOO_LATE}::interval`);
      const due = rowsOf<Due>(
        await this.db.execute(sql`
          UPDATE notifications SET pushed_at = now()
          WHERE id IN (SELECT id FROM notifications WHERE pushed_at IS NULL ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
          RETURNING id, tenant_id, membership_id, kind, sale_id, actor_name, data`),
      );
      if (due.length === 0) return 0;
      return await this.send(due);
    } catch (error) {
      this.logger.warn({ err: error instanceof Error ? error.message : String(error) }, "phone alerts not sent");
      return 0;
    }
  }

  private async send(due: Due[]) {
    const tenantIds = [...new Set(due.map((row) => row.tenant_id))];
    const membershipIds = [...new Set(due.map((row) => row.membership_id))];
    const saleIds = [...new Set(due.map((row) => row.sale_id).filter((id): id is string => Boolean(id)))];
    const [phones, names, numbers] = await Promise.all([
      this.db
        .select({ subscription: pushSubscriptions })
        .from(pushSubscriptions)
        .innerJoin(memberships, and(eq(memberships.tenantId, pushSubscriptions.tenantId), eq(memberships.id, pushSubscriptions.membershipId)))
        .where(and(inArray(pushSubscriptions.tenantId, tenantIds), inArray(pushSubscriptions.membershipId, membershipIds), eq(memberships.status, "ACTIVE"))),
      this.db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(inArray(organizations.id, tenantIds)),
      saleIds.length === 0
        ? Promise.resolve([])
        : this.db
            .select({ tenantId: sales.tenantId, id: sales.id, number: sql<string | null>`coalesce(${sales.saleNumber}, ${sales.invoiceNumber})` })
            .from(sales)
            .where(and(inArray(sales.tenantId, tenantIds), inArray(sales.id, saleIds))),
    ]);
    if (phones.length === 0) return 0;
    const business = new Map(names.map((row) => [row.id, row.name]));
    const saleNumber = new Map(numbers.map((row) => [`${row.tenantId}:${row.id}`, row.number]));

    const sends: Array<Promise<{ id: string; tenantId: string; result: string }>> = [];
    for (const row of due) {
      const data = (typeof row.data === "string" ? JSON.parse(row.data) : (row.data ?? {})) as Record<string, unknown>;
      const item = { kind: row.kind, saleId: row.sale_id, data };
      const payload: PushPayload = {
        id: row.id,
        business: business.get(row.tenant_id) ?? "",
        key: notificationTextKey(item),
        values: {
          ...planNoticeValues(data),
          number: (row.sale_id ? saleNumber.get(`${row.tenant_id}:${row.sale_id}`) : null) ?? (typeof data.number === "string" ? data.number : ""),
          name: row.actor_name,
          summary: typeof data.summary === "string" ? data.summary.slice(0, 300) : "",
        },
        url: notificationHref(item),
      };
      const body = JSON.stringify(payload);
      for (const { subscription } of phones) {
        if (subscription.tenantId !== row.tenant_id || subscription.membershipId !== row.membership_id) continue;
        sends.push(this.sender.send(subscription, body).then((result) => ({ id: subscription.id, tenantId: subscription.tenantId, result })));
      }
    }
    const results = await Promise.all(sends);
    const gone = results.filter((entry) => entry.result === "gone").map((entry) => entry.id);
    const sent = [...new Set(results.filter((entry) => entry.result === "sent").map((entry) => entry.id))];
    if (gone.length > 0) await this.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
    if (sent.length > 0) {
      await this.db
        .update(pushSubscriptions)
        .set({ lastSentAt: new Date() })
        .where(gone.length > 0 ? and(inArray(pushSubscriptions.id, sent), notInArray(pushSubscriptions.id, gone)) : inArray(pushSubscriptions.id, sent));
    }
    return results.filter((entry) => entry.result === "sent").length;
  }
}
