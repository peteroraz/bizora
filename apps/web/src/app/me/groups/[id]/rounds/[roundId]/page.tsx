"use client";

import { Badge, buttonVariants, Card, PageHeader, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay, formatPhone } from "@/i18n/format";
import { api } from "../../../../../../lib/api";
import { type Collector, GroupOffline, useGroup } from "../../../group-data";

type Line = { memberId: string; memberNo: number; name: string; phone: string | null; status: string; owedMinor: string; paidMinor: string; outstandingMinor: string; cancelledReason: string | null };
type RoundView = {
  round: { id: string; number: number; dueOn: string; ruleVersion: number; contributionMinor: string; passed: boolean; expectedMinor: string; paidMinor: string; collectors: Collector[] };
  members: Line[];
};

/** One round (ADR-134): what each member owes for it, and who collects it. */
export default function GroupRoundPage() {
  const { id, roundId } = useParams<{ id: string; roundId: string }>();
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [data, setData] = useState<RoundView | "missing" | "offline" | null>(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/rounds/${roundId}`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as RoundView) : "missing");
  }, [id, roundId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (view === null || data === null) return <Skeleton className="h-60 w-full" />;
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
  if (view === "missing" || data === "missing") {
    return (
      <Card className="space-y-3">
        <p>{t("rounds.missing")}</p>
        <Link href={`/me/groups/${id}/rounds`} className={buttonVariants({ variant: "secondary" })}>
          {t("rounds.back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const { round, members } = data;
  const money = (minor: string) => formatCurrency(BigInt(minor), group.currency, locale);

  return (
    <>
      <Link href={`/me/groups/${id}/rounds`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("rounds.back")}
      </Link>
      <PageHeader title={t("rounds.round", { number: round.number })} description={`${formatDay(round.dueOn, locale)} · ${group.name}`} />
      <Card>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="round-facts">
          <div>
            <dt className="text-muted">{t("rounds.expected")}</dt>
            <dd className="tabular-nums">{money(round.expectedMinor)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("rounds.received")}</dt>
            <dd className="tabular-nums">{money(round.paidMinor)}</dd>
          </div>
          {round.collectors.length ? (
            <div>
              <dt className="text-muted">{t("rounds.collectsLabel")}</dt>
              <dd>{round.collectors.map((item) => item.name).join(", ")}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-muted">{t("rounds.rules")}</dt>
            <dd>{t("rounds.rulesVersion", { version: round.ruleVersion })}</dd>
          </div>
        </dl>
      </Card>
      <p className="text-sm text-muted">{t("rounds.paidLater")}</p>
      <section className="space-y-2" aria-labelledby="round-members">
        <h2 id="round-members" className="text-lg font-semibold">
          {t("rounds.whoOwes")}
        </h2>
        {members.length === 0 ? (
          <Card>
            <p className="text-sm">{t("rounds.nobody")}</p>
          </Card>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-border" data-testid="round-members">
              {members.map((line) => (
                <li key={line.memberId}>
                  <Link href={`/me/groups/${id}/members/${line.memberId}`} className="flex min-h-11 items-start justify-between gap-3 px-4 py-3 hover:bg-secondary">
                    <span className="min-w-0">
                      <span className="block font-medium">
                        <span className="text-muted">{t("members.number", { no: line.memberNo })}</span> {line.name}
                      </span>
                      <span className="block text-sm text-muted">{line.cancelledReason ? t("rounds.cancelled") : line.phone ? formatPhone(line.phone) : t("members.noPhone")}</span>
                    </span>
                    <span className="text-right text-sm">
                      <span className="block tabular-nums">{money(line.outstandingMinor)}</span>
                      {line.status !== "active" ? <Badge>{t(`members.statuses.${line.status}`)}</Badge> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </>
  );
}
