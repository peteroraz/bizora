"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Button } from "@bizora/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { formatDay } from "../i18n/format";
import { api } from "../lib/api";
import type { ProfitReadiness as Readiness } from "../lib/money-client";

/**
 * What stands between the figures and estimated profit (ADR-075), each with the way to fix it. Confirming expenses
 * happens here: one tap for a day, one for a month.
 */
export function ProfitReadiness({
  readiness,
  view,
  day,
  hadExpenses,
  onChanged,
  compact = false,
}: {
  readiness: Readiness;
  /** day: confirming covers the day shown. month: it covers the month so far. */
  view: "day" | "month";
  day: string;
  /** Whether any expense is recorded in the period, so the button says "none" or "that's all". */
  hadExpenses: boolean;
  onChanged: () => void;
  compact?: boolean;
}) {
  const t = useTranslations("readiness");
  const locale = useFormatLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (readiness.ready) return null;

  async function confirm() {
    setBusy(true);
    setError("");
    const response = await api("/api/v1/money/expense-confirmations", { method: "POST", body: JSON.stringify({ period: view, date: day }) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(t("confirmFailed"));
      return;
    }
    onChanged();
  }

  const shops = readiness.expensesNotConfirmed;
  const days = new Set(shops.flatMap((shop) => shop.days));
  const monthName = day ? new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)) : "";
  const linkClass = "inline-flex min-h-11 items-center text-sm text-primary";

  return (
    <div className="space-y-2" data-testid="profit-readiness">
      <p className="font-medium">{t("notReady")}</p>
      {compact ? null : <p className="text-sm text-muted">{t("why")}</p>}
      <ul className="space-y-2 text-sm">
        {readiness.missingCostItems > 0 ? (
          <li data-testid="readiness-costs">
            <p>{t("missingCosts", { count: readiness.missingCostItems })}</p>
            {compact ? null : (
              <Link href="/app/stock/organize" className={linkClass}>
                {t("addCosts")}
              </Link>
            )}
          </li>
        ) : null}
        {shops.length > 0 ? (
          <li data-testid="readiness-expenses">
            <p>
              {view === "day" && days.size === 1
                ? shops.length > 1
                  ? t("expensesDayShops", { day: formatDay(day, locale), shops: shops.map((shop) => shop.name).join(", ") })
                  : t("expensesDay", { day: formatDay(day, locale) })
                : t("expensesDays", { count: days.size, month: monthName })}
            </p>
            {readiness.canConfirm ? (
              <Button type="button" size="sm" variant="secondary" className="mt-1" disabled={busy} onClick={() => void confirm()} data-testid="confirm-expenses">
                {view === "day" ? (hadExpenses ? t("confirmDayAll") : t("confirmDayNone")) : t("confirmMonth", { month: monthName })}
              </Button>
            ) : (
              <p className="text-muted">{t("askManager")}</p>
            )}
            {error ? (
              <p className="text-danger" role="alert">
                {error}
              </p>
            ) : null}
          </li>
        ) : null}
        {readiness.expensesWaiting > 0 ? (
          <li data-testid="readiness-waiting">
            <p>{t("expensesWaiting", { count: readiness.expensesWaiting })}</p>
            {compact ? null : (
              <Link href="/app/money/expenses" className={linkClass}>
                {t("reviewExpenses")}
              </Link>
            )}
          </li>
        ) : null}
        {readiness.offlineProblems > 0 ? (
          <li data-testid="readiness-offline">
            <p>{t("offlineProblems", { count: readiness.offlineProblems })}</p>
            {compact ? null : (
              <Link href="/app/sales/needs-you" className={linkClass}>
                {t("reviewProblems")}
              </Link>
            )}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
