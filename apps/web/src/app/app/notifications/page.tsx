"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { NOTIFICATION_KINDS, notificationHref, notificationTextKey, planNoticeValues } from "@bizora/contracts";
import { EmptyState, PageHeader } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { PhoneAlerts } from "../../../components/phone-alerts";
import { formatWhen } from "../../../i18n/format";
import { api } from "../../../lib/api";
import { usePlace } from "../../../lib/access-context";

type Notification = { id: string; kind: string; saleId: string | null; saleNumber: string | null; actorName: string | null; data?: { number?: string; summary?: string; reason?: string } & Record<string, unknown>; read: boolean; createdAt: string };

export default function NotificationsPage() {
  const t = useTranslations("notifications");
  const locale = useFormatLocale();
  const { timezone: timeZone } = usePlace();
  const [items, setItems] = useState<Notification[] | null>(null);

  useEffect(() => {
    void (async () => {
      const response = await api("/api/v1/notifications").catch(() => null);
      if (!response?.ok) {
        setItems([]);
        return;
      }
      const data = (await response.json()).data;
      setItems(data.items);
      if (data.unread > 0) {
        await api("/api/v1/notifications/read", { method: "POST", body: JSON.stringify({ all: true }) }).catch(() => null);
        window.dispatchEvent(new Event("bizora:notifications-read"));
      }
    })();
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={t("title")} intro={t("lead")} />
      <PhoneAlerts />
      {items && items.length === 0 ? <EmptyState title={t("emptyTitle")} description={t("emptyBody")} /> : null}
      {items && items.length > 0 ? (
        <ul className="divide-y divide-border rounded-card border border-border bg-card">
          {items.map((item) => {
            const text = (NOTIFICATION_KINDS as readonly string[]).includes(item.kind)
              ? t(`kind.${notificationTextKey(item)}`, { ...planNoticeValues(item.data), number: item.saleNumber ?? item.data?.number ?? "", name: item.actorName ?? t("someone"), summary: item.data?.summary ?? "" })
              : item.kind;
            return (
              <li key={item.id}>
                <Link href={notificationHref(item)} className="flex items-start justify-between gap-3 px-4 py-3">
                  <span className={item.read ? "text-sm" : "text-sm font-semibold"}>{text}</span>
                  <span className="shrink-0 text-xs text-muted">{formatWhen(item.createdAt, locale, timeZone)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
