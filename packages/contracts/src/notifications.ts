import { z } from "zod";

/** Every kind of in-app notification (ADR-016). Phone alerts (ADR-083) use the same kinds and the same wording. */
export const NOTIFICATION_KINDS = [
  "sale.paid",
  "sale.credit",
  "sale.released",
  "sale.comment",
  "sale.voided",
  "sale.below_price",
  "sale.credit_offline",
  "sale.closed_shop",
  "sale.typed_like_product",
  "sale.serial_conflict",
  "transfer.waiting",
  "transfer.not_received",
  "stock.request",
  "stock.request_approved",
  "stock.request_rejected",
  "work.locked_offline",
  "work.after_hours_offline",
  "business.suspended",
  "business.reinstated",
  "online.taken_down",
  "online.restored",
  "online.enquiry",
  "online.order",
  "support.reply",
  "plan.offer",
  "plan.sent_back",
  "plan.payment_recorded",
  "plan.started",
  "plan.ending",
  "plan.ended",
  "bizora.message",
  "ai.credits_low",
  "ai.credits_out",
  // Staff who sign in with a username (ADR-122): a manager's request waits, and the manager hears the answer.
  "staff.login_waiting",
  "staff.login_approved",
  "staff.login_refused",
  // Something that needed "Confirm it's you" was done by someone else (ADR-126): the owner hears of it.
  "owner.alert",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

type NotificationLink = { kind: string; saleId: string | null; data?: { reason?: unknown; action?: unknown; href?: unknown } | null };

/** Where a notification opens: transfers to check go to the transfers (ADR-031), stock changes to Stock (ADR-034). */
export function notificationHref(item: NotificationLink) {
  if (item.kind === "owner.alert") return typeof item.data?.href === "string" && /^\/app(\/|$)/.test(item.data.href) ? item.data.href : "/app/notifications";
  if (item.kind === "transfer.waiting") return "/app/money/transfers";
  if (item.kind === "online.enquiry") return "/app/enquiries";
  if (item.kind === "online.order") return "/app/enquiries?tab=orders";
  if (item.kind === "support.reply") return "/app/help";
  if (item.kind === "bizora.message") return "/app/notifications";
  if (item.kind.startsWith("plan.") || item.kind.startsWith("ai.")) return "/app/settings?tab=plan";
  if (item.kind.startsWith("online.")) return "/app/online";
  if (item.kind.startsWith("stock.")) return "/app/stock";
  if (item.kind.startsWith("staff.")) return "/app/staff";
  return item.saleId ? `/app/sales/${item.saleId}` : "/app";
}

/** The key of the notification's wording under `notifications.kind` in the web app's messages. */
export function notificationTextKey(item: NotificationLink) {
  if (item.kind === "sale.credit_offline") {
    const reason = item.data?.reason === "over_limit" || item.data?.reason === "both" ? item.data.reason : "not_approved";
    return `credit_offline_${reason}`;
  }
  if (item.kind === "owner.alert") return `owner_alert_${typeof item.data?.action === "string" && /^[a-z_]+$/.test(item.data.action) ? item.data.action : "other"}`;
  return item.kind.startsWith("sale.") ? item.kind.slice(5) : item.kind.replace(".", "_");
}

/**
 * Push services a phone alert may be sent to (ADR-083). The server posts to the address a phone gives it, so only
 * the browsers' own push services are accepted; anything else could make the server call an address of someone's
 * choosing.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function isPushServiceAddress(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/);

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(1000).refine(isPushServiceAddress, "Not a browser push service"),
  keys: z.object({ p256dh: base64url.min(80).max(100), auth: base64url.min(16).max(32) }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().max(1000) });

/** What a phone alert carries. Only what the in-app notification shows; never amounts (ADR-016). */
/** Words a plan notice carries in its data, filled into its text in the app and in phone alerts. */
export const PLAN_NOTICE_VALUES = ["plan", "reference", "endsOn", "when"] as const;

/** The plan notice words in a notification's data, as text. */
export function planNoticeValues(data: Record<string, unknown> | null | undefined) {
  const values: Partial<Record<(typeof PLAN_NOTICE_VALUES)[number], string>> = {};
  for (const key of PLAN_NOTICE_VALUES) if (typeof data?.[key] === "string") values[key] = (data[key] as string).slice(0, 120);
  return values;
}

export type PushPayload = {
  id: string;
  business: string;
  key: string;
  /** plan, reference, endsOn and when: for plan notices (ADR-088, ADR-089). */
  values: { number: string; name: string | null; summary: string } & Partial<Record<(typeof PLAN_NOTICE_VALUES)[number], string>>;
  url: string;
};

/**
 * Notifications for a person rather than a business (ADR-112): from their books and groups. Shown in the app and sent
 * as phone alerts, never with amounts (ADR-016).
 */
export const ACCOUNT_NOTIFICATION_KINDS = ["confirmation.answered", "space.joined", "space.left", "space.removed", "ai.credits_low", "ai.credits_out", "support.reply", "collection.rejected", "handover.reported", "handover.rejected"] as const;
export type AccountNotificationKind = (typeof ACCOUNT_NOTIFICATION_KINDS)[number];
export type AccountNotificationItem = { kind: string; spaceId: string | null; data?: Record<string, unknown> | null };

/** The key of its wording under `notifications.kind` in the web app's messages, as for business notifications. */
export function accountNotificationTextKey(item: AccountNotificationItem) {
  if (item.kind === "confirmation.answered") {
    const answer = item.data?.answer;
    return `confirmation_${answer === "not_received" || answer === "different_amount" || answer === "other" ? answer : "received"}`;
  }
  // A person's own AI credits (ADR-120), worded apart from a business's.
  if (item.kind === "ai.credits_low" || item.kind === "ai.credits_out") return `books_${item.kind.slice(3)}`;
  return item.kind.replace(".", "_");
}

/** Where a person's notification opens: the book or group it came from (My Books and Cooperatives screens). */
export function accountNotificationHref(item: AccountNotificationItem) {
  // A reply from Bukzora support to a message sent from My Books (ADR-130).
  if (item.kind === "support.reply") return "/me/help#messages";
  if (item.kind === "space.removed" || item.kind.startsWith("ai.") || !item.spaceId) return "/me";
  // Someone joining or leaving a group opens its officers (ADR-133); a book opens the book.
  // A rejected contribution (ADR-136) opens the group's rejected collections.
  if (item.kind === "collection.rejected") return `/me/groups/${item.spaceId}/collections?status=rejected`;
  // Hand-overs (ADR-141): one to confirm opens those waiting; a rejected one opens the rejected list.
  if (item.kind === "handover.reported") return `/me/groups/${item.spaceId}/handovers?status=reported`;
  if (item.kind === "handover.rejected") return `/me/groups/${item.spaceId}/handovers?status=rejected`;
  if (item.data?.spaceKind === "group") return `/me/groups/${item.spaceId}${item.kind === "space.joined" || item.kind === "space.left" ? "/officers" : ""}`;
  return `/me/spaces/${item.spaceId}`;
}

export const accountNotificationsReadSchema = z.object({ ids: z.array(z.string().uuid()).max(200).optional() });
