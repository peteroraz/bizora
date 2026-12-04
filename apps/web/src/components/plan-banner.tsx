import { getTranslations } from "next-intl/server";

export type PlanState = {
  plan: { name: string; endsOn: string | null; daysLeft: number | null; source: "payment" | "free_time" | null };
  next: { plan: string; startsOn: string } | null;
  ended: { plan: string; endedOn: string } | null;
};

/** "4 Jan": a whole day, no time zone. */
function dayText(value: string, locale: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
}

/**
 * Tells the people who run the business, at the top of every screen, that their plan ends within 7 days or has
 * just ended (ADR-089). Rendered on the server: no JavaScript is added to any screen.
 */
export async function PlanBanner({ state, show }: { state: PlanState | null; show: boolean }) {
  if (!show || !state) return null;
  const t = await getTranslations("planBanner");
  const link = (
    <a href="/app/settings?tab=plan" className="font-medium underline underline-offset-2">
      {t("renew")}
    </a>
  );
  if (state.ended) {
    return (
      <p className="border-b border-warning bg-warning-bg px-4 py-2 text-sm text-warning md:px-8" role="status" data-testid="plan-banner">
        {t("ended", { plan: state.ended.plan, date: dayText(state.ended.endedOn, "en-GB") })} {link}
      </p>
    );
  }
  const { plan } = state;
  // daysLeft counts today and the last day (1 on the last day); the banner says how far off the last day is.
  const untilLast = plan.daysLeft === null ? null : plan.daysLeft - 1;
  if (plan.source && plan.endsOn && untilLast !== null && untilLast <= 7 && !state.next) {
    return (
      <p className="border-b border-warning bg-warning-bg px-4 py-2 text-sm text-warning md:px-8" role="status" data-testid="plan-banner">
        {t("ending", { plan: plan.name, days: Math.max(untilLast, 0), date: dayText(plan.endsOn, "en-GB") })} {link}
      </p>
    );
  }
  return null;
}
