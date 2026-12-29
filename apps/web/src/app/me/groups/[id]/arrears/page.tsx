"use client";

import { Badge, buttonVariants, Card, EmptyState, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay, formatPhone } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { type Arrears, GroupOffline, useGroup } from "../../group-data";

type Item = { memberId: string; memberNo: number; name: string; phone: string | null; status: string; outstandingMinor: string; rounds: number; oldestDueOn: string; pastGrace: boolean };
type ArrearsView = { today: string; graceDays: number; totals: Arrears; items: Item[] };

/**
 * Arrears (ADR-134): members behind on rounds that have passed, the most owed first, with a phone to call. Worked out
 * from the rounds and the money received, never typed in. A penalty is never added by itself: the treasurer adds it
 * on the Penalties page (ADR-137).
 */
export default function GroupArrearsPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [data, setData] = useState<ArrearsView | "offline" | null>(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/arrears`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as ArrearsView) : null);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline" || data === "offline") {
    return (
      <GroupOffline
        onRetry={() => {
          void reload();
          void load();
        }}
      />
    );
  }
  if (view === "missing" || !view.group.permissions.includes("coop.members.read")) {
    return (
      <Card className="space-y-3">
        <p>{t("missing")}</p>
        <Link href="/me/groups" className={buttonVariants({ variant: "secondary" })}>
          {t("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const money = (minor: string) => formatCurrency(BigInt(minor), group.currency, locale);

  return (
    <>
      <Link href={`/me/groups/${id}/rounds`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("rounds.back")}
      </Link>
      <PageHeader title={t("arrears.title")} description={group.name} />
      {data === null ? (
        <Skeleton className="h-40 w-full" />
      ) : data.items.length === 0 ? (
        <EmptyState title={t("arrears.emptyTitle")} description={t("arrears.emptyLead")} />
      ) : (
        <>
          <p className="text-sm" data-testid="arrears-total">
            {t("arrears.total", { amount: money(data.totals.outstandingMinor), count: data.totals.members })}
          </p>
          <Card className="p-0">
            <ul className="divide-y divide-border" data-testid="arrears-list">
              {data.items.map((item) => (
                <li key={item.memberId} className="flex items-start justify-between gap-3 px-4 py-3">
                  <Link href={`/me/groups/${id}/members/${item.memberId}`} className="min-w-0 hover:underline">
                    <span className="block font-medium">
                      <span className="text-muted">{t("members.number", { no: item.memberNo })}</span> {item.name}
                    </span>
                    <span className="block text-sm text-muted">{t("arrears.rounds", { count: item.rounds, date: formatDay(item.oldestDueOn, locale) })}</span>
                    {item.status !== "active" ? <Badge>{t(`members.statuses.${item.status}`)}</Badge> : null}
                  </Link>
                  <span className="shrink-0 text-right">
                    <span className="block font-medium tabular-nums">{money(item.outstandingMinor)}</span>
                    {item.phone ? (
                      <a href={`tel:${item.phone}`} className="text-sm text-primary underline-offset-2 hover:underline">
                        {t("arrears.call", { phone: formatPhone(item.phone) })}
                      </a>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-sm text-muted">{data.graceDays > 0 ? t("arrears.graceLead", { days: data.graceDays }) : t("arrears.lead")}</p>
          {data.items.some((item) => item.pastGrace) ? (
            <Link href={`/me/groups/${id}/penalties`} className="text-sm text-primary underline-offset-2 hover:underline" data-testid="arrears-penalties">
              {t("arrears.penalties")}
            </Link>
          ) : null}
        </>
      )}
    </>
  );
}
