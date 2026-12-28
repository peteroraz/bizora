"use client";

import { Badge, buttonVariants, Card, EmptyState, PageHeader, Skeleton } from "@bizora/ui";
import { Users } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { useMe } from "../me-context";
import { GroupOffline } from "./group-data";

type Item = { id: string; name: string; kind: "rotating" | "savings"; label: string; role: string; currency: string };

/** My groups (ADR-131): the groups the person runs or belongs to, and Start a group while Cooperatives is in pilot. */
export default function GroupsPage() {
  const t = useTranslations("me.groups");
  const me = useMe();
  const [items, setItems] = useState<Item[] | "offline" | null>(null);

  const load = useCallback(() => {
    void api("/api/v1/groups")
      .then(async (response) => setItems(response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data.items as Item[]) : []))
      .catch(() => setItems("offline"));
  }, []);
  useEffect(load, [load]);

  const on = me.features.cooperatives;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("lead")}
        actions={
          on && Array.isArray(items) && items.length > 0 ? (
            <Link href="/me/groups/new" className={buttonVariants()}>
              {t("start")}
            </Link>
          ) : undefined
        }
      />
      {items === null ? <Skeleton className="h-24 w-full" /> : null}
      {items === "offline" ? <GroupOffline onRetry={load} /> : null}
      {Array.isArray(items) && items.length === 0 ? (
        on ? (
          <EmptyState title={t("emptyTitle")} description={t("emptyLead")} action={<Link href="/me/groups/new" className={buttonVariants()}>{t("start")}</Link>} />
        ) : (
          <Card className="space-y-1">
            <p className="font-medium">{t("offTitle")}</p>
            <p className="text-sm text-muted">{t("offLead")}</p>
          </Card>
        )
      ) : null}
      {Array.isArray(items) && items.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="groups-list">
            {items.map((item) => (
              <li key={item.id}>
                <Link href={`/me/groups/${item.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-secondary">
                  <Users className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.name}</span>
                    <span className="block text-sm text-muted">
                      {t(`labels.${item.label}`)} · {t(`kinds.${item.kind}`)}
                    </span>
                  </span>
                  <Badge>{t(`roles.${item.role}`)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
