"use client";

import type { GroupKind, GroupLabel, GroupRules } from "@bizora/contracts";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { useTranslations } from "next-intl";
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
  role: string;
  permissions: string[];
};
export type GroupView = { group: Group; today: string; rules: RuleVersion | null; upcoming: RuleVersion[]; versions: RuleVersion[] };

/** One group's profile and rules (ADR-131); "missing" when it isn't the person's or doesn't exist. */
export function useGroup(id: string) {
  const [view, setView] = useState<GroupView | "missing" | null>(null);
  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}`).catch(() => null);
    if (!response?.ok) {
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
