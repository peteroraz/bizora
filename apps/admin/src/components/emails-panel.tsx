"use client";

import { Badge, Button } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Section } from "@/components/section";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Email = { id: string; kind: string; subject: string; status: "sent" | "failed" | "logged"; canCheck: boolean; at: string };
const tone = { sent: "success", failed: "danger", logged: "neutral" } as const;

/** Emails Bukzora sent this person, and whether each arrived (ADR-086). Never their content. */
export function EmailsPanel({ userId }: { userId: string }) {
  const t = useTranslations("emails");
  const [items, setItems] = useState<Email[] | null>(null);
  const [checked, setChecked] = useState<Record<string, string>>({});

  useEffect(() => {
    void adminApi<{ items: Email[] }>(`/people/${userId}/emails`)
      .then((data) => setItems(data.items))
      .catch(() => setItems([]));
  }, [userId]);

  async function check(id: string) {
    setChecked((current) => ({ ...current, [id]: "checking" }));
    const result = await adminApi<{ status: string }>(`/people/${userId}/emails/${id}/status`).catch(() => ({ status: "unknown" }));
    setChecked((current) => ({ ...current, [id]: result.status }));
  }

  if (!items) return null;
  return (
    <Section title={t("title")}>
      {items.length === 0 ? <p className="text-sm text-muted">{t("none")}</p> : null}
      <ul className="space-y-2 text-sm" data-testid="emails">
        {items.map((email) => (
          <li key={email.id} className="flex flex-wrap items-center gap-3">
            <span className="w-36 shrink-0 text-muted">{when(email.at)}</span>
            <span className="min-w-0 flex-1">{email.subject}</span>
            <Badge tone={tone[email.status] ?? "neutral"}>{t(`status.${email.status}`)}</Badge>
            {email.canCheck ? (
              checked[email.id] && checked[email.id] !== "checking" ? (
                <span>{t.has(`events.${checked[email.id]}`) ? t(`events.${checked[email.id]}`) : checked[email.id]}</span>
              ) : (
                <Button size="sm" variant="outline" disabled={checked[email.id] === "checking"} onClick={() => void check(email.id)}>
                  {t("check")}
                </Button>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
