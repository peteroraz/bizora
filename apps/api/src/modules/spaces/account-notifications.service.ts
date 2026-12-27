import { Inject, Injectable } from "@nestjs/common";
import {
  accountNotificationHref,
  accountNotificationsReadSchema,
  accountNotificationTextKey,
  planNoticeValues,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  type AccountNotificationKind,
  type PushPayload,
} from "@bizora/contracts";
import { and, asc, count, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Logger } from "pino";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { accountNotifications, accountPushSubscriptions, spaces } from "../../db/schema.js";
import { DB, LOGGER, PUSH } from "../../tokens.js";
import type { PushSender } from "../notifications/push.sender.js";

/** Phones per person. Turning alerts on from an 11th phone drops the one set up longest ago. */
const PHONES_PER_PERSON = 10;
const BATCH = 20;
const TOO_LATE = "1 hour";
const LIST = 50;

type Due = { id: string; user_id: string; space_id: string | null; kind: string; actor_name: string | null; data: Record<string, unknown> | string | null };
const rowsOf = <T>(result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[];

/**
 * Notifications for a person, from their books and groups (ADR-112). Apart from business notifications, which belong
 * to a membership in one business: a person may have books and groups with or without a business. Written inside the
 * action's transaction; phone alerts go after it is saved, as for businesses (ADR-083), never with amounts.
 */
@Injectable()
export class AccountNotificationsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(PUSH) private readonly sender: PushSender,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async notify(executor: DbExecutor | AppDatabase, input: { userIds: string[]; spaceId: string | null; kind: AccountNotificationKind; actorName?: string | null; data?: Record<string, unknown> }) {
    const userIds = [...new Set(input.userIds)];
    if (userIds.length === 0) return;
    await executor.insert(accountNotifications).values(
      userIds.map((userId) => ({ id: newId(), userId, spaceId: input.spaceId, kind: input.kind, actorName: input.actorName?.slice(0, 160) ?? null, data: input.data ?? {} })),
    );
  }

  async list(userId: string) {
    const [items, [unread]] = await Promise.all([
      this.db
        .select({ notification: accountNotifications, spaceName: spaces.name, spaceKind: spaces.kind })
        .from(accountNotifications)
        .leftJoin(spaces, eq(spaces.id, accountNotifications.spaceId))
        .where(eq(accountNotifications.userId, userId))
        .orderBy(desc(accountNotifications.createdAt))
        .limit(LIST),
      this.db.select({ n: count() }).from(accountNotifications).where(and(eq(accountNotifications.userId, userId), isNull(accountNotifications.readAt))),
    ]);
    return {
      unread: Number(unread?.n ?? 0),
      items: items.map(({ notification, spaceName, spaceKind }) => ({
        id: notification.id,
        kind: notification.kind,
        spaceId: notification.spaceId,
        spaceName,
        spaceKind,
        actorName: notification.actorName,
        data: notification.data,
        textKey: accountNotificationTextKey(notification),
        href: accountNotificationHref(notification),
        read: notification.readAt !== null,
        createdAt: notification.createdAt.toISOString(),
      })),
    };
  }

  /** Marks some, or all, of the person's own notifications read. */
  async markRead(userId: string, raw: unknown) {
    const input = accountNotificationsReadSchema.parse(raw ?? {});
    const mine = and(eq(accountNotifications.userId, userId), isNull(accountNotifications.readAt));
    await this.db
      .update(accountNotifications)
      .set({ readAt: new Date() })
      .where(input.ids ? and(mine, inArray(accountNotifications.id, input.ids)) : mine);
    return this.list(userId);
  }

  publicKey() {
    return this.sender.publicKey;
  }

  async subscribe(userId: string, raw: unknown) {
    const input = pushSubscriptionSchema.parse(raw ?? {});
    const values = { userId, p256dh: input.keys.p256dh, auth: input.keys.auth };
    await this.db.transaction(async (tx) => {
      await tx
        .insert(accountPushSubscriptions)
        .values({ id: newId(), endpoint: input.endpoint, ...values })
        .onConflictDoUpdate({ target: accountPushSubscriptions.endpoint, set: { ...values, createdAt: new Date() } });
      const phones = await tx.select({ id: accountPushSubscriptions.id }).from(accountPushSubscriptions).where(eq(accountPushSubscriptions.userId, userId)).orderBy(asc(accountPushSubscriptions.createdAt));
      const extra = phones.slice(0, Math.max(0, phones.length - PHONES_PER_PERSON)).map((row) => row.id);
      if (extra.length > 0) await tx.delete(accountPushSubscriptions).where(inArray(accountPushSubscriptions.id, extra));
    });
    return { on: true };
  }

  async unsubscribe(userId: string, raw: unknown) {
    const input = pushUnsubscribeSchema.parse(raw ?? {});
    await this.db.delete(accountPushSubscriptions).where(and(eq(accountPushSubscriptions.endpoint, input.endpoint), eq(accountPushSubscriptions.userId, userId)));
    return { on: false };
  }

  /** Sends alerts for notifications saved since the last drain; each is claimed once. Never throws. */
  async drain() {
    try {
      if (!this.sender.publicKey) {
        await this.db.execute(sql`UPDATE account_notifications SET pushed_at = now() WHERE pushed_at IS NULL`);
        return 0;
      }
      await this.db.execute(sql`UPDATE account_notifications SET pushed_at = now() WHERE pushed_at IS NULL AND created_at < now() - ${TOO_LATE}::interval`);
      const due = rowsOf<Due>(
        await this.db.execute(sql`
          UPDATE account_notifications SET pushed_at = now()
          WHERE id IN (SELECT id FROM account_notifications WHERE pushed_at IS NULL ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
          RETURNING id, user_id, space_id, kind, actor_name, data`),
      );
      return due.length === 0 ? 0 : await this.send(due);
    } catch (error) {
      this.logger.warn({ err: error instanceof Error ? error.message : String(error) }, "account phone alerts not sent");
      return 0;
    }
  }

  private async send(due: Due[]) {
    const userIds = [...new Set(due.map((row) => row.user_id))];
    const spaceIds = [...new Set(due.map((row) => row.space_id).filter((id): id is string => Boolean(id)))];
    const [phones, names] = await Promise.all([
      this.db.select().from(accountPushSubscriptions).where(inArray(accountPushSubscriptions.userId, userIds)),
      spaceIds.length === 0 ? Promise.resolve([]) : this.db.select({ id: spaces.id, name: spaces.name }).from(spaces).where(inArray(spaces.id, spaceIds)),
    ]);
    if (phones.length === 0) return 0;
    const spaceName = new Map(names.map((row) => [row.id, row.name]));
    const sends: Array<Promise<{ id: string; result: string }>> = [];
    for (const row of due) {
      const data = (typeof row.data === "string" ? JSON.parse(row.data) : (row.data ?? {})) as Record<string, unknown>;
      const item = { kind: row.kind, spaceId: row.space_id, data };
      // The title is the book or group; the text has no amounts, as with business alerts (ADR-016).
      const payload: PushPayload = {
        id: row.id,
        business: (row.space_id ? spaceName.get(row.space_id) : null) ?? (typeof data.spaceName === "string" ? data.spaceName : "Bukzora"),
        key: accountNotificationTextKey(item),
        // A support reply (ADR-130) carries its case number and the start of the reply, as for a business.
        values: { number: typeof data.number === "string" ? data.number : "", name: row.actor_name, summary: typeof data.summary === "string" ? data.summary.slice(0, 300) : "", ...planNoticeValues(data) },
        url: accountNotificationHref(item),
      };
      const body = JSON.stringify(payload);
      for (const phone of phones) {
        if (phone.userId !== row.user_id) continue;
        sends.push(this.sender.send(phone, body).then((result) => ({ id: phone.id, result })));
      }
    }
    const results = await Promise.all(sends);
    const gone = results.filter((entry) => entry.result === "gone").map((entry) => entry.id);
    const sent = [...new Set(results.filter((entry) => entry.result === "sent").map((entry) => entry.id))];
    if (gone.length > 0) await this.db.delete(accountPushSubscriptions).where(inArray(accountPushSubscriptions.id, gone));
    if (sent.length > 0) {
      await this.db
        .update(accountPushSubscriptions)
        .set({ lastSentAt: new Date() })
        .where(gone.length > 0 ? and(inArray(accountPushSubscriptions.id, sent), notInArray(accountPushSubscriptions.id, gone)) : inArray(accountPushSubscriptions.id, sent));
    }
    return results.filter((entry) => entry.result === "sent").length;
  }
}
