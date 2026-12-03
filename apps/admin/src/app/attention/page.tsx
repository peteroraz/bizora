"use client";

import { Badge, Skeleton } from "@bizora/ui";
import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Reason = "errors" | "sync_refused" | "email_failed" | "gone_quiet" | "setup_stuck" | "invite_waiting";
type Entry = { id: string; name: string; phone: string | null; owner: string | null; lastActive: string | null; reasons: { reason: Reason; count: number; since: string | null }[] };
const tone: Record<Reason, "danger" | "warning" | "info"> = { errors: "danger", sync_refused: "danger", email_failed: "warning", gone_quiet: "warning", setup_stuck: "info", invite_waiting: "info" };

/** Businesses that need someone to look, and why (ADR-086), with a WhatsApp message to the owner one tap away. */
export default function AttentionPage() {
  const t = useTranslations("attention");
  const errors = useTranslations("errors");
  const allowed = useCan("businesses.read");
  const [items, setItems] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    void adminApi<{ items: Entry[] }>("/attention")
      .then((data) => setItems(data.items))
      .catch(() => setFailed(true));
  }, [allowed]);

  if (!allowed) return <p role="alert">{errors("notAllowed")}</p>;
  if (failed) return <p role="alert">{errors("generic")}</p>;

  const whatsApp = (entry: Entry) => {
    const digits = entry.phone?.replace(/\D/g, "");
    if (!digits) return null;
    const text = t("message", { owner: entry.owner ?? "", business: entry.name });
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted">{t("lead")}</p>
      </div>
      {!items ? (
        <Skeleton className="h-64 w-full" />
      ) : items.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <ul className="space-y-3" data-testid="attention">
          {items.map((entry) => {
            const link = whatsApp(entry);
            return (
              <li key={entry.id} className="space-y-2 rounded-card border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/businesses/${entry.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    {entry.name}
                  </Link>
                  {link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-2 hover:underline">
                      <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("whatsApp")}
                    </a>
                  ) : (
                    <span className="text-sm text-muted">{t("noPhone")}</span>
                  )}
                </div>
                <p className="text-sm text-muted">
                  {entry.owner ? t("owner", { name: entry.owner }) : null} {entry.lastActive ? t("lastActive", { when: when(entry.lastActive) }) : t("neverActive")}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {entry.reasons.map((reason) => (
                    <li key={reason.reason}>
                      <Badge tone={tone[reason.reason]}>{t(`reasons.${reason.reason}`, { count: reason.count, since: reason.since ? when(reason.since) : "" })}</Badge>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
