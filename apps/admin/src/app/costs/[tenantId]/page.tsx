"use client";

import { COST_PERIODS, type CostPeriod } from "@bizora/contracts";
import { Card, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ActivityTable, CostBars, PeriodPicker } from "@/components/cost-parts";
import { adminApi } from "@/lib/admin-api";
import { type BusinessCosts, lagosToday, usd } from "@/lib/costs";
import { day } from "@/lib/format";

/** One business's costs (ADR-093): what it was measured to use, by activity, and its share of what is not measured. */
export default function BusinessCostsPage() {
  const t = useTranslations("costs");
  const { tenantId } = useParams<{ tenantId: string }>();
  const [choice, setChoice] = useState<{ period: CostPeriod; ending: string } | null>(null);
  const [data, setData] = useState<BusinessCosts | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const period = params.get("period");
    const ending = params.get("ending");
    setChoice({ period: (COST_PERIODS as readonly string[]).includes(period ?? "") ? (period as CostPeriod) : "month", ending: ending && /^\d{4}-\d{2}-\d{2}$/.test(ending) ? ending : lagosToday() });
  }, []);

  useEffect(() => {
    if (!choice) return;
    setData(null);
    setProblem(null);
    adminApi<BusinessCosts>(`/costs/businesses/${tenantId}?period=${choice.period}&ending=${choice.ending}`)
      .then(setData)
      .catch((error: unknown) => setProblem(error instanceof Error && error.message ? error.message : t("failed")));
  }, [choice, tenantId, t]);

  return (
    <div className="space-y-6">
      <Link href="/costs" className="text-sm text-primary underline-offset-2 hover:underline">
        {t("back")}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{data?.name ?? t("businessTitle")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("businessLead")}</p>
      </div>
      {choice ? <PeriodPicker period={choice.period} ending={choice.ending} onChange={setChoice} /> : null}
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {!data ? (
        problem ? null : <Skeleton className="h-64" />
      ) : (
        <>
          <p className="text-sm text-muted">{t("range", { start: day(data.start), end: day(data.end) })}</p>
          <div className="grid gap-3 sm:grid-cols-3" data-testid="business-cost-totals">
            <Card className="p-4">
              <p className="text-sm text-muted">{t("total")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{usd(data.totals.totalMicros)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted">{t("measured")}</p>
              <p className="mt-1 text-xl font-medium tabular-nums">{usd(data.totals.measuredMicros)}</p>
              <p className="mt-1 text-xs text-muted">{t("measuredNote")}</p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-muted">{t("shared")}</p>
              <p className="mt-1 text-xl font-medium tabular-nums">{usd(data.totals.sharedMicros)}</p>
              <p className="mt-1 text-xs text-muted">{t("sharedNote")}</p>
            </Card>
          </div>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t(`chartTitle.${data.period}`)}</h2>
            <CostBars period={data.period} series={data.series} />
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t("activitiesTitle")}</h2>
            <ActivityTable lines={data.activities} />
          </Card>
        </>
      )}
    </div>
  );
}
