"use client";

import type { AiCredits } from "@bizora/contracts";
import { useFormatLocale } from "@/i18n/format-locale";

import { Card } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatCount, formatCurrency, formatDay } from "../i18n/format";
import { api } from "../lib/api";
import { PlanRequest } from "./plan-request";

type Summary = {
  next?: { plan: string; startsOn: string } | null;
  ended?: { plan: string; endedOn: string } | null;
  plan: { code: string; name: string; endsOn: string | null; daysLeft: number | null; source: "payment" | "free_time" | null };
  limits: { max_branches: number; max_staff: number; max_devices: number; ai_monthly_credits?: number; features?: Record<string, boolean> };
  usage: { max_branches: number; max_staff: number; max_devices: number };
  credits?: AiCredits;
  /** ADR-103: photos a product, welcome-page photos, and items online at a time (null: all). */
  shows?: { productPhotos: number; homePhotos: number; onlineItems: number | null };
};
type History = {
  periods: { id: string; plan: string; startsOn: string; endsOn: string; source: "payment" | "free_time"; endedEarly: boolean }[];
  payments: { id: string; reference: string; amountMinor: string; currency: string; method: string; paidOn: string }[];
};

const FEATURES = ["ai", "online", "whatsapp_automation"] as const;
const LIMITS = ["max_branches", "max_staff", "max_devices"] as const;

/** Settings › Plan (ADR-087): the plan in force, when it ends, what it allows, and what Bukzora has recorded. */
export function PlanPanel() {
  const t = useTranslations("planPanel");
  const locale = useFormatLocale();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [history, setHistory] = useState<History | null>(null);

  useEffect(() => {
    void Promise.all([api("/api/v1/plan"), api("/api/v1/plan/history")])
      .then(async ([planResponse, historyResponse]) => {
        setSummary(planResponse.ok ? (await planResponse.json()).data : null);
        setHistory(historyResponse.ok ? (await historyResponse.json()).data : { periods: [], payments: [] });
      })
      .catch(() => setHistory({ periods: [], payments: [] }));
  }, []);

  if (!summary) return null;
  const { plan, limits, usage } = summary;
  const features = limits.features ?? {};
  const ending = plan.daysLeft !== null && plan.daysLeft <= 7;

  return (
    <div className="space-y-4" data-testid="plan-panel">
      <Card className="space-y-2">
        <p className="text-sm text-muted">{t("current")}</p>
        <p className="text-xl font-semibold" data-testid="plan-name">
          {plan.name}
        </p>
        {plan.endsOn && plan.daysLeft !== null ? (
          <p className={`text-sm ${ending ? "font-medium text-warning" : "text-muted"}`} data-testid="plan-ends">
            {t(plan.source === "free_time" ? "freeTimeEnds" : "ends", { date: formatDay(plan.endsOn, locale), days: plan.daysLeft })}
          </p>
        ) : (
          <p className="text-sm text-muted">{t("noEnd")}</p>
        )}
        {summary.next ? (
          <p className="text-sm" data-testid="plan-next">
            {t("next", { plan: summary.next.plan, date: formatDay(summary.next.startsOn, locale) })}
          </p>
        ) : null}
        {summary.ended ? (
          <p className="text-sm font-medium text-warning" data-testid="plan-ended">
            {t("ended", { plan: summary.ended.plan, date: formatDay(summary.ended.endedOn, locale) })}
          </p>
        ) : null}
      </Card>

      <PlanRequest />

      <Card className="space-y-3">
        <h2 className="text-base font-semibold">{t("allows")}</h2>
        <ul className="divide-y divide-border text-sm">
          {LIMITS.map((limit) => (
            <li key={limit} className="flex justify-between gap-3 py-2">
              <span>{t(`limits.${limit}`)}</span>
              <span className="tabular-nums" data-testid={`plan-limit-${limit}`}>
                {t("used", { used: formatCount(usage[limit], locale), limit: formatCount(limits[limit], locale) })}
              </span>
            </li>
          ))}
          <li className="flex justify-between gap-3 py-2">
            <span>{t("limits.ai_monthly_credits")}</span>
            <span className={`tabular-nums text-right ${summary.credits && summary.credits.state !== "ok" ? "text-warning" : ""}`} data-testid="plan-ai-credits">
              {summary.credits
                ? t("creditsUsed", { used: formatCount(summary.credits.used, locale), limit: formatCount(summary.credits.allowance, locale), date: formatDay(summary.credits.resetsOn, locale) })
                : t("perMonth", { count: formatCount(limits.ai_monthly_credits ?? 0, locale) })}
            </span>
          </li>
          {summary.shows ? (
            <>
              <li className="flex justify-between gap-3 py-2">
                <span>{t("shows.productPhotos")}</span>
                <span className="tabular-nums" data-testid="plan-shows-productPhotos">
                  {formatCount(summary.shows.productPhotos, locale)}
                </span>
              </li>
              <li className="flex justify-between gap-3 py-2">
                <span>{t("shows.homePhotos")}</span>
                <span className="tabular-nums" data-testid="plan-shows-homePhotos">
                  {formatCount(summary.shows.homePhotos, locale)}
                </span>
              </li>
              <li className="flex justify-between gap-3 py-2">
                <span>{t("shows.onlineItems")}</span>
                <span className="tabular-nums" data-testid="plan-shows-onlineItems">
                  {summary.shows.onlineItems === null ? t("shows.all") : formatCount(summary.shows.onlineItems, locale)}
                </span>
              </li>
            </>
          ) : null}
          {FEATURES.map((feature) => (
            <li key={feature} className="flex justify-between gap-3 py-2">
              <span>{t(`features.${feature}`)}</span>
              <span className={features[feature] === false ? "text-muted" : "font-medium text-success"} data-testid={`plan-feature-${feature}`}>
                {features[feature] === false ? t("notIncluded") : t("included")}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">{t("alwaysFree")}</p>
      </Card>

      {history && (history.periods.length > 0 || history.payments.length > 0) ? (
        <Card className="space-y-3" data-testid="plan-history">
          <h2 className="text-base font-semibold">{t("history")}</h2>
          {history.periods.length > 0 ? (
            <ul className="divide-y divide-border text-sm">
              {history.periods.map((period) => (
                <li key={period.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium">
                    {period.plan}
                    {period.source === "free_time" ? ` (${t("freeTime")})` : ""}
                  </span>
                  <span className="text-muted tabular-nums">
                    {t("period", { from: formatDay(period.startsOn, locale), to: formatDay(period.endsOn, locale) })}
                    {period.endedEarly ? ` · ${t("endedEarly")}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {history.payments.length > 0 ? (
            <>
              <h3 className="text-sm font-semibold">{t("payments")}</h3>
              <ul className="divide-y divide-border text-sm">
                {history.payments.map((payment) => (
                  <li key={payment.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>
                      {payment.reference} · {t(`methods.${payment.method}`)}
                    </span>
                    <span className="tabular-nums">
                      {formatCurrency(BigInt(payment.amountMinor), payment.currency, locale)} · {formatDay(payment.paidOn, locale)} ·{" "}
                      <a className="text-primary underline underline-offset-2" href={`/api/v1/plan/payments/${payment.id}/receipt`} target="_blank" rel="noreferrer">
                        {t("receipt")}
                      </a>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
