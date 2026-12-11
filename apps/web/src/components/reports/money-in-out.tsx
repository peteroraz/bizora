"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Card } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { Line, PeriodPicker, periodTitle, ReportActions, shift, type Period } from "./shared";

type Flow = {
  period: Period;
  from: string;
  to: string;
  periodTo: string;
  today: string;
  currency: string;
  openingMinor: string;
  inMinor: string;
  outMinor: string;
  closingMinor: string;
  movedBetweenOwnMinor: string;
  moneyIn: { kind: string; amountMinor: string }[];
  moneyOut: { kind: string; amountMinor: string }[];
  months: { month: string; inMinor: string; outMinor: string; netMinor: string }[] | null;
};

/** Money in and out (ADR-100): cash, bank and POS together, from the start of a period to its end, by cause. */
export function MoneyInOut() {
  const t = useTranslations("reports");
  const c = useTranslations("reports.cf");
  const locale = useFormatLocale();
  const [period, setPeriod] = useState<Period>("month");
  const [day, setDay] = useState("");
  const [flow, setFlow] = useState<Flow | null>(null);
  const [failed, setFailed] = useState(false);

  const query = (nextPeriod: Period, nextDay: string) => new URLSearchParams({ period: nextPeriod, ...(nextDay ? { date: nextDay } : {}) }).toString();
  const load = useCallback(async (nextPeriod: Period, nextDay: string) => {
    setFailed(false);
    const response = await api(`/api/v1/reports/cash-flow?${query(nextPeriod, nextDay)}`).catch(() => null);
    if (!response?.ok) return setFailed(true);
    const data = ((await response.json()) as { data: Flow }).data;
    setFlow(data);
    if (!nextDay) setDay(data.today);
  }, []);

  useEffect(() => {
    void load("month", "");
  }, [load]);

  const money = (minor: string) => (flow ? formatCurrency(BigInt(minor), flow.currency, locale) : "");
  const kind = (value: string) => (c.has(`kinds.${value}`) ? c(`kinds.${value}`) : value);
  const choose = (nextPeriod: Period, nextDay: string) => {
    setPeriod(nextPeriod);
    setDay(nextDay);
    void load(nextPeriod, nextDay);
  };
  const monthName = (month: string) => new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <div className="space-y-4" data-testid="report-cf">
      <PeriodPicker
        period={period}
        title={flow ? periodTitle(period, flow.from, flow.periodTo, locale) : ""}
        atLatest={flow ? flow.periodTo >= flow.today : true}
        onPeriod={(next) => choose(next, day)}
        onMove={(by) => choose(period, shift(day, period, by))}
      />
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {flow ? (
        <>
          <Card>
            <h2 className="text-lg font-semibold">{c("title", { period: periodTitle(period, flow.from, flow.periodTo, locale) })}</h2>
            <p className="text-xs text-muted">{c("lead")}</p>
            <dl className="mt-3 text-sm">
              <Line label={c("opening")} value={money(flow.openingMinor)} strong />
              <p className="pt-2 text-xs font-medium text-muted">{c("in")}</p>
              {flow.moneyIn.length === 0 ? <p className="py-1.5 text-muted">{c("none")}</p> : null}
              {flow.moneyIn.map((line) => (
                <Line key={line.kind} label={kind(line.kind)} value={`+ ${money(line.amountMinor)}`} indent />
              ))}
              <Line label={c("totalIn")} value={`+ ${money(flow.inMinor)}`} strong />
              <p className="pt-2 text-xs font-medium text-muted">{c("out")}</p>
              {flow.moneyOut.length === 0 ? <p className="py-1.5 text-muted">{c("none")}</p> : null}
              {flow.moneyOut.map((line) => (
                <Line key={line.kind} label={kind(line.kind)} value={`− ${money(line.amountMinor)}`} indent />
              ))}
              <Line label={c("totalOut")} value={`− ${money(flow.outMinor)}`} strong />
              <Line label={c("closing")} value={money(flow.closingMinor)} strong testId="cf-closing" />
            </dl>
            {flow.movedBetweenOwnMinor !== "0" ? <p className="mt-2 text-xs text-muted">{c("moved", { amount: money(flow.movedBetweenOwnMinor) })}</p> : null}
          </Card>
          {flow.months && flow.months.length > 0 ? (
            <Card className="overflow-x-auto">
              <h3 className="text-sm font-medium">{c("byMonth")}</h3>
              <table className="mt-2 w-full min-w-[22rem] text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-1 text-left font-medium">{c("month")}</th>
                    <th className="py-1 text-right font-medium">{c("in")}</th>
                    <th className="py-1 text-right font-medium">{c("out")}</th>
                    <th className="py-1 text-right font-medium">{c("net")}</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {flow.months.map((month) => (
                    <tr key={month.month} className="border-t border-border">
                      <td className="py-1.5">{monthName(month.month)}</td>
                      <td className="py-1.5 text-right">{money(month.inMinor)}</td>
                      <td className="py-1.5 text-right">{money(month.outMinor)}</td>
                      <td className="py-1.5 text-right">{money(month.netMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
          <ReportActions csvPath={`/api/v1/reports/cash-flow.csv?${query(period, day)}`} fileName={`bizora-money-in-and-out-${flow.from}.csv`} />
        </>
      ) : null}
    </div>
  );
}
