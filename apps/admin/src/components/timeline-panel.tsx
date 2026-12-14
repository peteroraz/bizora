"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Section } from "@/components/section";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Item = { at: string; kind: string; who: string | null; detail: string | null; count?: number };
const ATTENTION = new Set(["sync_refused", "server_errors", "email_failed", "case_reported"]);

/** A business's story, newest first (ADR-086): its account, staff, phones, Bukzora's own actions, what went wrong. */
export function TimelinePanel({ tenantId }: { tenantId: string }) {
  const t = useTranslations("timeline");
  const audit = useTranslations("audit");
  const [items, setItems] = useState<Item[] | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    void adminApi<{ items: Item[] }>(`/businesses/${tenantId}/timeline`)
      .then((data) => setItems(data.items))
      .catch(() => setItems([]));
  }, [tenantId]);

  if (!items) return null;
  const label = (item: Item) => {
    if (item.kind.startsWith("account.")) {
      const key = `account.${item.kind.slice(8).replaceAll(".", "_")}`;
      return t.has(key) ? t(key) : item.kind.slice(8);
    }
    if (item.kind.startsWith("bizora.")) {
      const key = `actions.${item.kind.slice(7).replaceAll(".", "_")}`;
      return t("bizora", { what: audit.has(key) ? audit(key) : item.kind.slice(7) });
    }
    return t(`kinds.${item.kind}`, { count: item.count ?? 0, detail: item.detail ?? "" });
  };
  const shown = all ? items : items.slice(0, 25);

  return (
    <Section title={t("title")}>
      <ol className="space-y-2 text-sm" data-testid="timeline">
        {shown.map((item, index) => (
          <li key={`${item.at}-${item.kind}-${index}`} className="flex gap-3">
            <span className="w-36 shrink-0 text-muted">{when(item.at)}</span>
            <span className={ATTENTION.has(item.kind) ? "font-medium text-danger" : undefined}>
              {label(item)}
              {item.who ? <span className="text-muted"> · {item.who}</span> : null}
              {item.kind.startsWith("bizora.") && item.detail ? <span className="text-muted"> · {item.detail}</span> : null}
            </span>
          </li>
        ))}
      </ol>
      {!all && items.length > 25 ? (
        <button type="button" className="text-sm text-primary underline-offset-2 hover:underline" onClick={() => setAll(true)}>
          {t("more", { count: items.length - 25 })}
        </button>
      ) : null}
    </Section>
  );
}
