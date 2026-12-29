"use client";

import { Badge, Button, buttonVariants, Card, EmptyState, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { type Arrears, type Collector, type ComingRound, GroupOffline, useGroup } from "../../group-data";

type Round = { id: string; number: number; dueOn: string; ruleVersion: number; expectedMinor: string; paidMinor: string; membersOwing: number; collectors: Collector[] };
type RoundsView = { today: string; roundsFrom: string; items: Round[]; nextBefore: number | null; coming: ComingRound[]; arrears: Arrears };

/**
 * A group's rounds (ADR-134): the next ones, then each round made so far with what it should bring in and how many
 * members owe it. Money received comes with recording contributions (CO5).
 */
export default function GroupRoundsPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [rounds, setRounds] = useState<RoundsView | "offline" | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/rounds`).catch(() => null);
    setRounds(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as RoundsView) : null);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function older(before: number) {
    setMore(true);
    const response = await api(`/api/v1/groups/${id}/rounds?before=${before}`).catch(() => null);
    setMore(false);
    if (!response?.ok) return;
    const page = (await response.json()).data as RoundsView;
    setRounds((current) => (current && current !== "offline" ? { ...current, items: [...current.items, ...page.items], nextBefore: page.nextBefore } : current));
  }

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline" || rounds === "offline") {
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
  const day = (iso: string) => formatDay(iso, locale);
  const turn = (collectors: Collector[] | undefined) => (collectors?.length ? t("rounds.collects", { names: collectors.map((item) => item.name).join(", ") }) : null);

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("rounds.title")} description={group.name} />
      {rounds === null ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          {BigInt(rounds.arrears.outstandingMinor) > 0n ? (
            <Link href={`/me/groups/${id}/arrears`} className="block rounded-card border border-warning bg-warning-bg p-4" data-testid="rounds-arrears">
              <span className="block font-medium">{t("rounds.arrearsTitle", { amount: money(rounds.arrears.outstandingMinor) })}</span>
              <span className="block text-sm">{t("rounds.arrearsLead", { count: rounds.arrears.members })}</span>
            </Link>
          ) : null}

          {rounds.coming.length > 0 ? (
            <section className="space-y-2" aria-labelledby="rounds-coming">
              <h2 id="rounds-coming" className="text-lg font-semibold">
                {t("rounds.comingTitle")}
              </h2>
              <Card className="p-0">
                <ul className="divide-y divide-border" data-testid="rounds-coming">
                  {rounds.coming.map((round) => (
                    <li key={round.number} className="flex items-start justify-between gap-3 px-4 py-3">
                      <span className="min-w-0">
                        <span className="block font-medium">{t("rounds.round", { number: round.number })}</span>
                        <span className="block text-sm text-muted">{[day(round.dueOn), turn(round.collectors)].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className="text-right text-sm tabular-nums">{money(round.expectedMinor)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <p className="text-sm text-muted">{t("rounds.comingLead")}</p>
            </section>
          ) : null}

          <section className="space-y-2" aria-labelledby="rounds-made">
            <h2 id="rounds-made" className="text-lg font-semibold">
              {t("rounds.madeTitle")}
            </h2>
            {rounds.items.length === 0 ? (
              <EmptyState title={t("rounds.emptyTitle")} description={t("rounds.emptyLead", { date: day(rounds.roundsFrom) })} />
            ) : (
              <Card className="p-0">
                <ul className="divide-y divide-border" data-testid="rounds-made">
                  {rounds.items.map((round) => (
                    <li key={round.id}>
                      <Link href={`/me/groups/${id}/rounds/${round.id}`} className="flex min-h-11 items-start justify-between gap-3 px-4 py-3 hover:bg-secondary">
                        <span className="min-w-0">
                          <span className="block font-medium">
                            {t("rounds.round", { number: round.number })} {round.dueOn === rounds.today ? <Badge tone="info">{t("rounds.today")}</Badge> : null}
                          </span>
                          <span className="block text-sm text-muted">{[day(round.dueOn), turn(round.collectors)].filter(Boolean).join(" · ")}</span>
                        </span>
                        <span className="text-right text-sm">
                          <span className="block tabular-nums">{t("rounds.paidOf", { paid: money(round.paidMinor), expected: money(round.expectedMinor) })}</span>
                          <span className="block text-muted">{t("rounds.owing", { count: round.membersOwing })}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {rounds.nextBefore ? (
              <Button variant="secondary" disabled={more} onClick={() => void older(rounds.nextBefore!)}>
                {t("rounds.older")}
              </Button>
            ) : null}
            <p className="text-sm text-muted">{t("rounds.paidLater")}</p>
          </section>
        </>
      )}
    </>
  );
}
