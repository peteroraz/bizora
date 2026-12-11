"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Card } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { Line, PeriodPicker, periodTitle, ReportActions, shift, ShopPicker, type Period, type Shop } from "./shared";

type Figures = {
  salesMinor: string;
  discountsMinor: string;
  returnsMinor: string;
  revenueMinor: string;
  costOfSalesMinor: string;
  grossProfitMinor: string;
  posCashoutFeesMinor: string;
  expensesMinor: string;
  profitMinor: string;
  notFromSalesMinor: string;
  collectedMinor: string;
};
type Report = {
  period: Period;
  from: string;
  to: string;
  periodTo: string;
  today: string;
  currency: string;
  previous: { from: string; to: string };
  current: Figures;
  before: Figures;
  expenses: { name: string; amountMinor: string; previousMinor: string }[];
  profitStatus: "known" | "partial" | "unknown";
  readiness: { ready: boolean; missingCostItems: number; expensesWaiting: number; offlineProblems: number; expensesNotConfirmed: unknown[] };
};

/** Profit and loss (ADR-100): the same figures as Money › Profit, laid out as a statement beside the period before. */
export function ProfitAndLoss({ shops, wholeBusiness }: { shops: Shop[]; wholeBusiness: boolean }) {
  const t = useTranslations("reports");
  const p = useTranslations("reports.pl");
  const locale = useFormatLocale();
  const [period, setPeriod] = useState<Period>("month");
  const [day, setDay] = useState("");
  const [shop, setShop] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  const query = (nextPeriod: Period, nextDay: string, nextShop: string) => new URLSearchParams({ period: nextPeriod, ...(nextDay ? { date: nextDay } : {}), ...(nextShop ? { branchId: nextShop } : {}) }).toString();
  const load = useCallback(async (nextPeriod: Period, nextDay: string, nextShop: string) => {
    setFailed(false);
    const response = await api(`/api/v1/reports/profit-and-loss?${query(nextPeriod, nextDay, nextShop)}`).catch(() => null);
    if (!response?.ok) return setFailed(true);
    const data = ((await response.json()) as { data: Report }).data;
    setReport(data);
    if (!nextDay) setDay(data.today);
  }, []);

  useEffect(() => {
    void load("month", "", "");
  }, [load]);

  const money = (minor: string) => (report ? formatCurrency(BigInt(minor), report.currency, locale) : "");
  const minus = (minor: string) => (minor === "0" ? money(minor) : `− ${money(minor)}`);
  const choose = (nextPeriod: Period, nextDay: string, nextShop = shop) => {
    setPeriod(nextPeriod);
    setDay(nextDay);
    void load(nextPeriod, nextDay, nextShop);
  };
  const loss = report ? BigInt(report.current.profitMinor) < 0n : false;
  const lossBefore = report ? BigInt(report.before.profitMinor) < 0n : false;
  const abs = (minor: string) => (minor.startsWith("-") ? minor.slice(1) : minor);

  return (
    <div className="space-y-4" data-testid="report-pl">
      <PeriodPicker
        period={period}
        title={report ? periodTitle(period, report.from, report.periodTo, locale) : ""}
        atLatest={report ? report.periodTo >= report.today : true}
        onPeriod={(next) => choose(next, day)}
        onMove={(by) => choose(period, shift(day, period, by))}
      />
      {wholeBusiness ? (
        <ShopPicker
          shops={shops}
          value={shop}
          onChange={(next) => {
            setShop(next);
            void load(period, day, next);
          }}
        />
      ) : null}
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {report ? (
        <>
          {!report.readiness.ready || report.profitStatus !== "known" ? (
            <p className="rounded-control border border-warning bg-warning/10 p-3 text-sm" role="note" data-testid="report-pl-warning">
              {report.profitStatus !== "known"
                ? p("noCost")
                : report.readiness.expensesWaiting > 0
                  ? p("notReady.waiting", { count: report.readiness.expensesWaiting })
                  : report.readiness.offlineProblems > 0
                    ? p("notReady.offline", { count: report.readiness.offlineProblems })
                    : report.readiness.missingCostItems > 0
                      ? p("noCost")
                      : p("notReady.notConfirmed")}{" "}
              <Link href="/app/money/profit" className="font-medium text-primary underline underline-offset-2">
                {p("seeWhat")}
              </Link>
            </p>
          ) : null}
          <Card>
            <h2 className="text-lg font-semibold">{p("title", { period: periodTitle(period, report.from, report.periodTo, locale) })}</h2>
            <p className="text-xs text-muted">{p("lead")}</p>
            <dl className="mt-3 text-sm">
              <div className="grid grid-cols-[1fr_auto_auto] gap-3 pb-1 text-xs text-muted">
                <span />
                <span className="text-right">{p("thisPeriod")}</span>
                <span className="w-28 text-right">{p("before")}</span>
              </div>
              <Line label={p("sold")} value={money(report.current.salesMinor)} before={money(report.before.salesMinor)} />
              <Line label={p("discounts")} value={minus(report.current.discountsMinor)} before={minus(report.before.discountsMinor)} indent />
              <Line label={p("returns")} value={minus(report.current.returnsMinor)} before={minus(report.before.returnsMinor)} indent />
              <Line label={p("revenue")} value={money(report.current.revenueMinor)} before={money(report.before.revenueMinor)} strong testId="pl-revenue" />
              <Line label={p("cost")} value={minus(report.current.costOfSalesMinor)} before={minus(report.before.costOfSalesMinor)} />
              <Line label={p("gross")} value={money(report.current.grossProfitMinor)} before={money(report.before.grossProfitMinor)} strong />
              {report.current.posCashoutFeesMinor !== "0" || report.before.posCashoutFeesMinor !== "0" ? (
                <Line label={p("posFees")} value={money(report.current.posCashoutFeesMinor)} before={money(report.before.posCashoutFeesMinor)} />
              ) : null}
              <p className="pt-2 text-xs font-medium text-muted">{p("runningCosts")}</p>
              {report.expenses.length === 0 ? <p className="py-1.5 text-muted">{p("noExpenses")}</p> : null}
              {report.expenses.map((entry) => (
                <Line key={entry.name} label={entry.name} value={minus(entry.amountMinor)} before={minus(entry.previousMinor)} indent />
              ))}
              <Line label={p("totalCosts")} value={minus(report.current.expensesMinor)} before={minus(report.before.expensesMinor)} strong />
              <Line
                label={loss ? p("loss") : p("profit")}
                value={money(abs(report.current.profitMinor))}
                before={`${lossBefore ? `${p("lossShort")} ` : ""}${money(abs(report.before.profitMinor))}`}
                strong
                testId="pl-profit"
              />
            </dl>
          </Card>
          <Card className="space-y-1 text-sm">
            <Line label={p("collected")} value={money(report.current.collectedMinor)} />
            <p className="text-xs text-muted">{p("collectedHint")}</p>
            {report.current.notFromSalesMinor !== "0" ? (
              <>
                <Line label={p("notFromSales")} value={money(report.current.notFromSalesMinor)} />
                <p className="text-xs text-muted">{p("notFromSalesHint")}</p>
              </>
            ) : null}
          </Card>
          <ReportActions csvPath={`/api/v1/reports/profit-and-loss.csv?${query(period, day, shop)}`} fileName={`bizora-profit-and-loss-${report.from}.csv`} />
        </>
      ) : null}
    </div>
  );
}
