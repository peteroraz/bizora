"use client";

import { useTranslations } from "next-intl";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency } from "@/i18n/format";
import type { GroupNumbers, Numbers } from "./group-data";

/**
 * The five numbers, always shown apart (ADR-136, section 1.4): expected so far, reported and not yet checked,
 * verified, still outstanding, and, for the group, the money available by where it is held. For a member, what they
 * paid ahead takes the last place.
 */
export function FiveNumbers({ numbers, currency, testId }: { numbers: Numbers | GroupNumbers; currency: string; testId: string }) {
  const t = useTranslations("me.groups.numbers");
  const locale = useFormatLocale();
  const money = (minor: string) => formatCurrency(BigInt(minor), currency, locale);
  const available = "available" in numbers ? numbers.available : null;
  const rows: [string, string, string | null][] = [
    ["expected", money(numbers.expectedMinor), t("expectedHint")],
    ["reported", money(numbers.reportedMinor), t("reportedHint")],
    ["verified", money(numbers.verifiedMinor), null],
    ["outstanding", money(numbers.outstandingMinor), t("outstandingHint")],
  ];
  if (available) {
    const where = [
      BigInt(available.bankMinor) ? t("inBank", { amount: money(available.bankMinor) }) : null,
      BigInt(available.treasurerMinor) ? t("withTreasurer", { amount: money(available.treasurerMinor) }) : null,
      BigInt(available.collectorsMinor) ? t("withCollectors", { amount: money(available.collectorsMinor) }) : null,
    ].filter(Boolean);
    rows.push(["available", money(available.totalMinor), where.length ? where.join(", ") : null]);
  } else if (BigInt(numbers.aheadMinor) > 0n) {
    rows.push(["ahead", money(numbers.aheadMinor), t("aheadHint")]);
  }
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3" data-testid={testId}>
      {rows.map(([key, value, hint]) => (
        <div key={key} data-number={key}>
          <dt className="text-muted">{t(key)}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
          {hint ? <dd className="text-xs text-muted">{hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
