"use client";

import type { CoopMemberStatus, GroupKind, GroupLabel, GroupRules } from "@bizora/contracts";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { useTranslations } from "next-intl";
import { Button, Card } from "@bizora/ui";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../lib/api";

export type RuleVersion = { id: string; version: number; effectiveFrom: string; rules: GroupRules; createdAt: string; createdBy: string };
export type Group = {
  id: string;
  name: string;
  currency: string;
  timeZone: string;
  kind: GroupKind;
  label: GroupLabel;
  description: string | null;
  state: string | null;
  area: string | null;
  contactName: string | null;
  contactPhone: string | null;
  registrationNo: string | null;
  showMemberNames: boolean;
  keepPrivateDetails: boolean;
  officersReady: boolean;
  members: MemberCounts;
  /** Rounds are counted from this day (ADR-134). */
  roundsFrom: string;
  rounds: RoundsSummary;
  role: string;
  permissions: string[];
};
export type MemberCounts = { active: number; on_hold: number; left: number };
export type Arrears = { outstandingMinor: string; members: number };
export type ComingRound = { number: number; dueOn: string; expectedMinor: string; collectors?: Collector[] };
export type Collector = { memberNo: number; name: string };
/** The five numbers (ADR-136): expected so far, reported and not yet checked, verified, outstanding, and available. */
export type Numbers = { expectedMinor: string; reportedMinor: string; verifiedMinor: string; outstandingMinor: string; aheadMinor: string };
export type GroupNumbers = Numbers & {
  available: { totalMinor: string; bankMinor: string; treasurerMinor: string; collectorsMinor: string };
  /** Penalties, beside the five numbers (ADR-137): owed, and rounds past grace with none added yet. */
  penalties: { owedMinor: string; owed: number; toAdd: number };
  /** Hand-overs waiting to be confirmed (ADR-141). */
  handovers: { waiting: number; waitingMinor: string };
};
export type RoundsSummary = { last: { id: string; number: number; dueOn: string } | null; next: ComingRound | null; arrears: Arrears; numbers: GroupNumbers };
export type MemberRounds = Numbers & { next: ComingRound | null; penaltiesOwedMinor: string };

/** The day members join by default: the group's first counted round, when that has come; otherwise today. */
export function defaultJoinDay(group: Pick<Group, "roundsFrom">, today: string) {
  return group.roundsFrom <= today ? group.roundsFrom : today;
}
export type Member = {
  id: string;
  memberNo: number;
  name: string;
  phone: string | null;
  linked: boolean;
  status: CoopMemberStatus;
  joinedOn: string;
  leftOn: string | null;
  contributionMinor: string | null;
  payoutPosition: number | null;
};
export type NextOfKin = { name: string; phone?: string | null; relationship?: string | null };
export type Plan = { code: string; name: string; members: number; collectors: number };
export type MembersView = { items: Member[]; counts: MemberCounts; plan: Plan | null; largest: number | null };
export type GroupView = { group: Group; today: string; rules: RuleVersion | null; upcoming: RuleVersion[]; versions: RuleVersion[] };

/**
 * One group's profile and rules (ADR-131); "missing" when it isn't the person's or doesn't exist, "offline" when the
 * network didn't answer (groups need the network, ADR-133).
 */
export function useGroup(id: string) {
  const [view, setView] = useState<GroupView | "missing" | "offline" | null>(null);
  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}`).catch(() => null);
    if (!response || response.status >= 500) {
      setView("offline");
      return;
    }
    if (!response.ok) {
      setView("missing");
      return;
    }
    setView((await response.json()).data as GroupView);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  return { view, setView, reload: load };
}

/** The rules in plain sentences, for the group's page and the rule history. */
export function useRuleSentences(currency: string) {
  const t = useTranslations("me.groups.rules");
  const locale = useFormatLocale();
  const money = useCallback((minor: string) => formatCurrency(BigInt(minor), currency, locale), [currency, locale]);
  const day = useCallback((iso: string) => formatDay(iso, locale), [locale]);
  const sentences = useCallback(
    (kind: GroupKind, rules: GroupRules) => {
      const lines = [t(`each.${rules.frequency}`, { amount: money(rules.contributionMinor) }), t("firstRound", { start: day(rules.startOn) })];
      // Custom rounds (ADR-134): the dates themselves, the first few.
      if (rules.frequency === "custom" && rules.customDates?.length) {
        const shown = rules.customDates.slice(0, 6).map(day).join(", ");
        lines.push(rules.customDates.length > 6 ? t("datesMore", { dates: shown, more: rules.customDates.length - 6 }) : t("dates", { dates: shown }));
      }
      if (kind === "rotating") {
        lines.push(t(`order.${rules.payoutOrder ?? "organiser"}`));
        lines.push(t("collect", { count: rules.payoutsPerRound }));
      }
      if (BigInt(rules.adminFeeMinor) > 0n) lines.push(t("fee", { amount: money(rules.adminFeeMinor) }));
      lines.push(BigInt(rules.penalty.amountMinor) > 0n ? t("penalty", { amount: money(rules.penalty.amountMinor), days: rules.penalty.graceDays }) : t("noPenalty"));
      if (kind === "savings" && rules.withdrawal) {
        lines.push(t("withdrawal", { days: rules.withdrawal.noticeDays, min: money(rules.withdrawal.minBalanceMinor), fee: money(rules.withdrawal.feeMinor) }));
      }
      lines.push(t("approvals.payouts", { count: rules.approvals.payouts }));
      if (kind === "savings") lines.push(t("approvals.withdrawals", { count: rules.approvals.withdrawals }));
      lines.push(t("approvals.corrections", { count: rules.approvals.corrections }));
      return lines;
    },
    [t, money, day],
  );
  return { sentences, day };
}

/** No answer from the network: groups are kept online, so say so and offer to try again. */
export function GroupOffline({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("me.groups");
  return (
    <Card className="space-y-3" role="alert" data-testid="group-offline">
      <p className="font-medium">{t("offlineTitle")}</p>
      <p className="text-sm text-muted">{t("offlineLead")}</p>
      <Button variant="secondary" onClick={onRetry}>
        {t("tryAgain")}
      </Button>
    </Card>
  );
}
