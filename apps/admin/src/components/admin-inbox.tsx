"use client";

import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Inbox = { unread: number; items: { id: string; kind: string; title: string; body: string; link: string; read: boolean; at: string }[] };

/**
 * What Bukzora staff are told (ADR-097): new upgrade requests and payments to check. Each carries the whole story;
 * tapping it marks it read and opens its page. Checked when the portal opens and every minute after.
 */
export function AdminInbox() {
  const t = useTranslations("inbox");
  const router = useRouter();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setInbox(await adminApi<Inbox>("/notifications").catch(() => null));
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !panel.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  async function go(item: Inbox["items"][number]) {
    setOpen(false);
    if (!item.read) setInbox(await adminApi<Inbox>("/notifications/read", { method: "POST", body: { ids: [item.id] } }).catch(() => inbox));
    router.push(item.link);
  }

  const unread = inbox?.unread ?? 0;
  return (
    <div className="relative" ref={panel}>
      <button
        type="button"
        className="relative flex h-9 w-9 items-center justify-center rounded-control hover:bg-white/10"
        aria-label={unread ? t("labelUnread", { count: unread }) : t("label")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-testid="admin-inbox"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unread ? (
          <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-pill bg-danger px-1 text-center text-xs font-semibold text-white" data-testid="admin-inbox-count">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-[min(26rem,90vw)] rounded-card border border-border bg-card text-fg shadow-lg" role="dialog" aria-label={t("title")}>
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="font-semibold">{t("title")}</p>
            {unread ? (
              <button type="button" className="text-sm text-primary underline-offset-2 hover:underline" onClick={() => void adminApi<Inbox>("/notifications/read", { method: "POST", body: {} }).then(setInbox)}>
                {t("allRead")}
              </button>
            ) : null}
          </div>
          {!inbox || inbox.items.length === 0 ? (
            <p className="p-3 text-sm text-muted">{t("empty")}</p>
          ) : (
            <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">
              {inbox.items.map((item) => (
                <li key={item.id}>
                  <button type="button" className="w-full space-y-1 p-3 text-left hover:bg-secondary" onClick={() => void go(item)} data-testid="admin-inbox-item">
                    <span className="flex items-start gap-2">
                      {!item.read ? <span className="mt-1.5 h-2 w-2 shrink-0 rounded-pill bg-primary" aria-label={t("unread")} /> : null}
                      <span className="font-medium">{item.title}</span>
                    </span>
                    <span className="block whitespace-pre-line text-sm text-muted">{item.body}</span>
                    <span className="block text-xs text-muted">{when(item.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
