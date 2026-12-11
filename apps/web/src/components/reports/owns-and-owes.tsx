"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Card, Input } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { dayTitle, Line, ReportActions } from "./shared";

type Sheet = {
  asOf: string;
  today: string;
  currency: string;
  has: { key: string; amountMinor: string }[];
  cashByShop: { name: string; amountMinor: string }[];
  owes: { key: string; amountMinor: string }[];
  owners: { key: string; amountMinor: string }[];
  totalHasMinor: string;
  totalOwesMinor: string;
  totalOwnersMinor: string;
  worthMinor: string;
  balanced: boolean;
};

/** What the business owns and owes (ADR-100): the balance sheet, in a trader's words, on any day. */
export function OwnsAndOwes() {
  const t = useTranslations("reports");
  const b = useTranslations("reports.bs");
  const locale = useFormatLocale();
  const [day, setDay] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (nextDay: string) => {
    setFailed(false);
    const response = await api(`/api/v1/reports/balance-sheet${nextDay ? `?date=${nextDay}` : ""}`).catch(() => null);
    if (!response?.ok) return setFailed(true);
    const data = ((await response.json()) as { data: Sheet }).data;
    setSheet(data);
    if (!nextDay) setDay(data.asOf);
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  const money = (minor: string) => (sheet ? formatCurrency(BigInt(minor), sheet.currency, locale) : "");
  const label = (key: string) => (b.has(`lines.${key}`) ? b(`lines.${key}`) : key);

  return (
    <div className="space-y-4" data-testid="report-bs">
      <label className="flex flex-wrap items-center gap-2 text-sm print:hidden">
        {b("on")}
        <Input
          type="date"
          className="w-auto"
          value={day}
          max={sheet?.today}
          onChange={(event) => {
            setDay(event.target.value);
            if (event.target.value) void load(event.target.value);
          }}
          aria-label={b("on")}
        />
      </label>
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {sheet ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card>
              <p className="text-sm text-muted">{b("hasTotal")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{money(sheet.totalHasMinor)}</p>
            </Card>
            <Card>
              <p className="text-sm text-muted">{b("owesTotal")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{money(sheet.totalOwesMinor)}</p>
            </Card>
            <Card>
              <p className="text-sm text-muted">{b("worth")}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="bs-worth">
                {money(sheet.worthMinor)}
              </p>
              <p className="text-xs text-muted">{b("worthHint")}</p>
            </Card>
          </div>
          <Card>
            <h2 className="text-lg font-semibold">{b("title", { day: dayTitle(sheet.asOf, locale) })}</h2>
            <h3 className="mt-3 text-sm font-medium text-muted">{b("has")}</h3>
            <dl className="text-sm">
              {sheet.has.map((line) => (
                <div key={line.key}>
                  <Line label={label(line.key)} value={money(line.amountMinor)} />
                  {line.key === "cash" && sheet.cashByShop.length > 1
                    ? sheet.cashByShop.map((shop) => <Line key={shop.name} label={shop.name} value={money(shop.amountMinor)} indent />)
                    : null}
                </div>
              ))}
              <Line label={b("hasTotal")} value={money(sheet.totalHasMinor)} strong testId="bs-has" />
            </dl>
            <h3 className="mt-4 text-sm font-medium text-muted">{b("owes")}</h3>
            <dl className="text-sm">
              {sheet.owes.length === 0 ? <p className="py-1.5 text-muted">{b("owesNothing")}</p> : null}
              {sheet.owes.map((line) => (
                <Line key={line.key} label={label(line.key)} value={money(line.amountMinor)} />
              ))}
              <Line label={b("owesTotal")} value={money(sheet.totalOwesMinor)} strong />
            </dl>
            <h3 className="mt-4 text-sm font-medium text-muted">{b("owners")}</h3>
            <dl className="text-sm">
              {sheet.owners.map((line) => (
                <Line key={line.key} label={label(line.key)} value={money(line.amountMinor)} />
              ))}
              <Line label={b("ownersTotal")} value={money(sheet.totalOwnersMinor)} strong />
            </dl>
            <p className={`mt-3 text-xs ${sheet.balanced ? "text-muted" : "text-danger"}`} data-testid="bs-balanced">
              {sheet.balanced ? b("balanced") : b("notBalanced")}
            </p>
          </Card>
          <ReportActions csvPath={`/api/v1/reports/balance-sheet.csv?date=${sheet.asOf}`} fileName={`bizora-owns-and-owes-${sheet.asOf}.csv`} />
        </>
      ) : null}
    </div>
  );
}
