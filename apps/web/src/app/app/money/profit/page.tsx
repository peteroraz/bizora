"use client";

import { Permission } from "@bizora/contracts";
import { Card, PageHeader } from "@bizora/ui";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BackLink } from "../../../../components/action-link";
import { DaySwitcher } from "../../../../components/day-switcher";
import { RequireAccess } from "../../../../components/require-access";
import { formatCurrency, formatDay } from "../../../../i18n/format";
import { api } from "../../../../lib/api";
import type { Profit } from "../../../../lib/money-client";
import { uncostedSalesNote } from "../../../../lib/profit-note";

type View = "day" | "month";

/** Profit for a day or for the month so far, worked out from the books (ADR-028). */
function ProfitScreen() {
  const t = useTranslations("money");
  const locale = useLocale();
  const [view, setView] = useState<View>("day");
  const [day, setDay] = useState("");
  const [profit, setProfit] = useState<Profit | null>(null);

  const load = useCallback(async (nextView: View, nextDay: string) => {
    const query = nextView === "month" && nextDay ? `?from=${nextDay.slice(0, 8)}01&to=${nextDay}` : nextDay ? `?from=${nextDay}&to=${nextDay}` : "";
    const response = await api(`/api/v1/money/profit${query}`).catch(() => null);
    if (!response?.ok) return;
    const data = (await response.json()).data as Profit;
    setProfit(data);
    if (!nextDay) setDay(data.to);
  }, []);

  useEffect(() => {
    void load("day", "");
  }, [load]);

  const money = (minor: string | bigint) => (profit ? formatCurrency(BigInt(minor), profit.currency, locale) : "");
  const books = profit ? BigInt(profit.profitMinor) : 0n;
  const missing = profit ? uncostedSalesNote(profit.salesMinor, profit.uncostedSalesMinor, profit.profitStatus) : null;
  const nothing = profit && profit.salesMinor === "0" && profit.expensesMinor === "0" && profit.costOfSalesMinor === "0" && profit.posCashoutFeesMinor === "0";
  const monthName = day ? new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)) : "";

  return (
    <div className="space-y-6">
      <BackLink href="/app/money">{t("back")}</BackLink>
      <PageHeader title={t("profit.title")} intro={t("profit.lead")} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-2" role="tablist">
          {(["day", "month"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={view === option}
              className={`min-h-11 rounded-control border px-4 text-sm font-medium ${view === option ? "border-primary bg-primary text-primary-fg" : "border-border"}`}
              onClick={() => {
                const today = profit?.today ?? day;
                setView(option);
                if (option === "month") setDay(today);
                void load(option, option === "month" ? today : day);
              }}
            >
              {option === "day" ? t("profit.viewDay") : t("profit.viewMonth")}
            </button>
          ))}
        </div>
        {view === "day" && profit ? (
          <DaySwitcher
            day={day}
            today={profit.today}
            onChange={(next) => {
              setDay(next);
              void load("day", next);
            }}
          />
        ) : view === "month" ? (
          <p className="text-sm text-muted">{t("profit.monthLabel", { month: monthName })}</p>
        ) : null}
      </div>
      {profit ? (
        <Card className="space-y-4" data-testid="profit-card">
          <div>
            <p className="text-sm text-muted">{books < 0n ? t("profit.loss") : t("profit.profit")}</p>
            <p className={`text-3xl font-semibold tabular-nums ${books < 0n ? "text-danger" : "text-success"}`} data-testid="profit-amount">
              {money(books < 0n ? -books : books)}
            </p>
            {profit.estimatedProfitMinor != null ? (
              <p className="text-sm text-muted" data-testid="profit-estimate">
                {t("profit.withEstimates", { amount: money(profit.estimatedProfitMinor) })}
              </p>
            ) : null}
            {missing ? (
              <div className="mt-2 space-y-1 text-sm text-muted" data-testid="profit-uncosted">
                <p>
                  {missing.percent === "under1"
                    ? t("profit.uncostedTiny", { amount: money(missing.amountMinor) })
                    : t("profit.uncosted", { amount: money(missing.amountMinor), percent: missing.percent })}
                </p>
                <p>{t("profit.uncostedNote")}</p>
                <Link href="/app/stock/organize" className="inline-flex min-h-11 items-center text-primary">
                  {t("profit.addCostsLink")}
                </Link>
              </div>
            ) : null}
            {profit.expensesAwaitingApproval > 0 ? <p className="mt-1 text-xs text-warning">{t("profit.waiting", { count: profit.expensesAwaitingApproval })}</p> : null}
          </div>
          {nothing ? (
            <p className="text-sm text-muted">{t("profit.noActivity")}</p>
          ) : (
            <dl className="space-y-1 text-sm">
              {profit.discountsMinor !== "0" || profit.returnsMinor !== "0" ? (
                <>
                  <Line label={t("profit.sales")} value={money(profit.salesMinor)} />
                  {profit.discountsMinor !== "0" ? <Line label={t("profit.discounts")} value={`− ${money(profit.discountsMinor)}`} /> : null}
                  {profit.returnsMinor !== "0" ? <Line label={t("profit.returns")} value={`− ${money(profit.returnsMinor)}`} /> : null}
                </>
              ) : null}
              <Line label={t("profit.revenue")} value={money(profit.netSalesMinor)} strong={profit.discountsMinor !== "0" || profit.returnsMinor !== "0"} bold testId="profit-revenue" />
              <Line label={t("profit.cost")} value={`− ${money(profit.costOfSalesMinor)}`} />
              <Line label={t("profit.gross")} value={money(profit.grossProfitMinor)} strong />
              {profit.posCashoutFeesMinor !== "0" ? <Line label={t("profit.posFees")} value={`+ ${money(profit.posCashoutFeesMinor)}`} /> : null}
              <Line label={t("profit.expenses")} value={`− ${money(profit.expensesMinor)}`} />
              <ul className="space-y-1 pl-4 text-muted">
                {profit.expenses.map((expense) => (
                  <li key={expense.name} className="flex justify-between gap-3">
                    <span>{expense.name}</span>
                    <span className="tabular-nums">{money(expense.amountMinor)}</span>
                  </li>
                ))}
              </ul>
            </dl>
          )}
          {!nothing ? (
            <div className="rounded-control bg-sidebar px-3 py-2 text-sm" data-testid="profit-collected">
              <p className="flex justify-between gap-3 font-medium">
                <span>{t("profit.collected")}</span>
                <span className="tabular-nums">{money(profit.collectedMinor)}</span>
              </p>
              <p className="mt-1 text-xs text-muted">{t("profit.collectedHint")}</p>
            </div>
          ) : null}
          {profit.notFromSalesMinor !== "0" ? (
            <p className="rounded-control bg-sidebar px-3 py-2 text-sm" data-testid="profit-not-from-sales">
              {t("profit.notFromSales", { amount: money(profit.notFromSalesMinor) })}
            </p>
          ) : null}
          <p className="text-xs text-muted">{t("profit.costNote")}</p>
        </Card>
      ) : null}
      {view === "month" && profit?.days && profit.days.length > 1 ? (
        <Card>
          <p className="text-sm font-medium">{t("profit.byDay")}</p>
          <ul className="mt-2 divide-y divide-border text-sm" data-testid="profit-days">
            {profit.days.map((row) => {
              const amount = BigInt(row.profitMinor);
              return (
                <li key={row.date} className="flex min-h-10 items-center justify-between gap-3">
                  <span>{formatDay(row.date, locale)}</span>
                  <span className="text-muted tabular-nums">{money(row.netSalesMinor)}</span>
                  <span className={`tabular-nums ${amount < 0n ? "text-danger" : ""}`}>{money(row.profitMinor)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function Line({ label, value, strong, bold, testId }: { label: string; value: string; strong?: boolean; bold?: boolean; testId?: string }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "border-t border-border pt-1 font-medium" : bold ? "font-medium" : ""}`} data-testid={testId}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

export default function ProfitPage() {
  return (
    <RequireAccess anyOf={[Permission.REPORTS_PROFIT_READ]}>
      <ProfitScreen />
    </RequireAccess>
  );
}
