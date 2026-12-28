"use client";

import { amountText, GROUP_CUSTOM_DATES_MAX, GROUP_FREQUENCIES, GROUP_PAYOUT_ORDERS, parseAmount, type GroupFrequency, type GroupKind, type GroupRules } from "@bizora/contracts";
import { Button, FormField, Input, Select, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";

/** Empty amount boxes mean 0, as people leave a fee or penalty empty when there is none. */
function amount(form: FormData, name: string, currency: string, required: boolean): bigint | null {
  const text = String(form.get(name) ?? "").trim();
  if (!text) return required ? null : 0n;
  return parseAmount(text, currency);
}
const whole = (form: FormData, name: string) => Math.max(0, Math.floor(Number(form.get(name) ?? 0) || 0));
const two = (form: FormData, name: string) => (String(form.get(name)) === "2" ? 2 : 1) as 1 | 2;

/** Reads the rules from the form, or says which field is wrong. */
export function readRules(form: FormData, kind: GroupKind, currency: string): { rules: GroupRules } | { field: string } {
  const contribution = amount(form, "contribution", currency, true);
  if (!contribution || contribution <= 0n) return { field: "contribution" };
  const fee = amount(form, "adminFee", currency, false);
  const penalty = amount(form, "penalty", currency, false);
  if (fee === null) return { field: "adminFee" };
  if (penalty === null) return { field: "penalty" };
  let withdrawal: GroupRules["withdrawal"] = null;
  if (kind === "savings") {
    const min = amount(form, "minBalance", currency, false);
    const withdrawalFee = amount(form, "withdrawalFee", currency, false);
    if (min === null) return { field: "minBalance" };
    if (withdrawalFee === null) return { field: "withdrawalFee" };
    withdrawal = { noticeDays: Math.min(90, whole(form, "noticeDays")), minBalanceMinor: min.toString(), feeMinor: withdrawalFee.toString() };
  }
  const otherRules = String(form.get("otherRules") ?? "").trim();
  const frequency = String(form.get("frequency")) as GroupFrequency;
  // Custom rounds (ADR-134): the dates typed, sorted; the first is the first round.
  const customDates = frequency === "custom" ? [...new Set(form.getAll("customDate").map(String).filter(Boolean))].sort() : null;
  if (customDates && customDates.length === 0) return { field: "customDates" };
  return {
    rules: {
      contributionMinor: contribution.toString(),
      frequency,
      startOn: customDates?.[0] ?? String(form.get("startOn")),
      customDates,
      payoutOrder: kind === "rotating" ? (String(form.get("payoutOrder")) as GroupRules["payoutOrder"]) : null,
      payoutsPerRound: kind === "rotating" ? Math.min(10, Math.max(1, whole(form, "payoutsPerRound"))) : 1,
      adminFeeMinor: fee.toString(),
      penalty: { amountMinor: penalty.toString(), graceDays: Math.min(60, whole(form, "graceDays")) },
      withdrawal,
      approvals: { payouts: two(form, "approvePayouts"), withdrawals: kind === "savings" ? two(form, "approveWithdrawals") : 1, corrections: two(form, "approveCorrections") },
      otherRules: otherRules || null,
    },
  };
}

const show = (minor: string | undefined, currency: string) => (minor && BigInt(minor) > 0n ? amountText(BigInt(minor), currency) : "");

/** The rule fields (section 1.4): plain fields, with the group's other rules in its own words. */
export function RulesFields({ kind, currency, defaults }: { kind: GroupKind; currency: string; defaults: Partial<GroupRules> & { frequency: GroupFrequency; startOn: string } }) {
  const t = useTranslations("me.groups.form");
  const field = (id: string) => `group-${id}`;
  const [frequency, setFrequency] = useState<GroupFrequency>(defaults.frequency);
  return (
    <fieldset className="space-y-4">
      <legend className="text-lg font-semibold">{t("rulesTitle")}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={field("contribution")} label={t("contribution", { currency })}>
          <Input id={field("contribution")} name="contribution" inputMode="decimal" autoComplete="off" required defaultValue={show(defaults.contributionMinor, currency)} />
        </FormField>
        <FormField id={field("frequency")} label={t("frequency")}>
          <Select id={field("frequency")} name="frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as GroupFrequency)}>
            {GROUP_FREQUENCIES.map((frequency) => (
              <option key={frequency} value={frequency}>
                {t(`frequencies.${frequency}`)}
              </option>
            ))}
          </Select>
        </FormField>
        {frequency !== "custom" ? (
          <FormField id={field("startOn")} label={t("startOn")}>
            <Input id={field("startOn")} name="startOn" type="date" required defaultValue={defaults.startOn} />
          </FormField>
        ) : null}
      </div>
      {frequency === "custom" ? <CustomDates defaults={defaults.customDates?.length ? defaults.customDates : [""]} /> : null}

      {kind === "rotating" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id={field("payoutOrder")} label={t("payoutOrder")}>
            <Select id={field("payoutOrder")} name="payoutOrder" defaultValue={defaults.payoutOrder ?? "fixed"}>
              {GROUP_PAYOUT_ORDERS.map((order) => (
                <option key={order} value={order}>
                  {t(`orders.${order}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id={field("payoutsPerRound")} label={t("payoutsPerRound")} hint={t("payoutsPerRoundHint")}>
            <Input id={field("payoutsPerRound")} name="payoutsPerRound" type="number" min={1} max={10} inputMode="numeric" defaultValue={defaults.payoutsPerRound ?? 1} />
          </FormField>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={field("adminFee")} label={t(kind === "rotating" ? "adminFeeRotating" : "adminFeeSavings")} hint={t("emptyIsNone")}>
          <Input id={field("adminFee")} name="adminFee" inputMode="decimal" autoComplete="off" defaultValue={show(defaults.adminFeeMinor, currency)} />
        </FormField>
        <FormField id={field("penalty")} label={t("penalty")} hint={t("emptyIsNone")}>
          <Input id={field("penalty")} name="penalty" inputMode="decimal" autoComplete="off" defaultValue={show(defaults.penalty?.amountMinor, currency)} />
        </FormField>
        <FormField id={field("graceDays")} label={t("graceDays")}>
          <Input id={field("graceDays")} name="graceDays" type="number" min={0} max={60} inputMode="numeric" defaultValue={defaults.penalty?.graceDays ?? 0} />
        </FormField>
      </div>

      {kind === "savings" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField id={field("noticeDays")} label={t("noticeDays")}>
            <Input id={field("noticeDays")} name="noticeDays" type="number" min={0} max={90} inputMode="numeric" defaultValue={defaults.withdrawal?.noticeDays ?? 0} />
          </FormField>
          <FormField id={field("minBalance")} label={t("minBalance")} hint={t("emptyIsNone")}>
            <Input id={field("minBalance")} name="minBalance" inputMode="decimal" autoComplete="off" defaultValue={show(defaults.withdrawal?.minBalanceMinor, currency)} />
          </FormField>
          <FormField id={field("withdrawalFee")} label={t("withdrawalFee")} hint={t("emptyIsNone")}>
            <Input id={field("withdrawalFee")} name="withdrawalFee" inputMode="decimal" autoComplete="off" defaultValue={show(defaults.withdrawal?.feeMinor, currency)} />
          </FormField>
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("approvalsTitle")}</p>
        <p className="text-sm text-muted">{t("approvalsLead")}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {(kind === "savings" ? (["Payouts", "Withdrawals", "Corrections"] as const) : (["Payouts", "Corrections"] as const)).map((what) => {
            const key = what.toLowerCase() as "payouts" | "withdrawals" | "corrections";
            return (
              <FormField key={what} id={field(`approve${what}`)} label={t(`approve.${key}`)}>
                <Select id={field(`approve${what}`)} name={`approve${what}`} defaultValue={String(defaults.approvals?.[key] ?? 1)}>
                  <option value="1">{t("approvers.one")}</option>
                  <option value="2">{t("approvers.two")}</option>
                </Select>
              </FormField>
            );
          })}
        </div>
      </div>

      <FormField id={field("otherRules")} label={t("otherRules")} hint={t("otherRulesHint")}>
        <Textarea id={field("otherRules")} name="otherRules" maxLength={2000} rows={3} defaultValue={defaults.otherRules ?? ""} />
      </FormField>
    </fieldset>
  );
}

/** The group's own round dates (ADR-134): one box a date, with Add another date. At least one. */
function CustomDates({ defaults }: { defaults: string[] }) {
  const t = useTranslations("me.groups.form");
  const [dates, setDates] = useState(() => defaults.map((value, index) => ({ key: index, value })));
  const [next, setNext] = useState(defaults.length);
  return (
    <fieldset className="space-y-2" data-testid="custom-dates">
      <legend className="text-sm font-medium">{t("customDates")}</legend>
      <p className="text-sm text-muted">{t("customDatesHint")}</p>
      <ol className="space-y-2">
        {dates.map((date, index) => (
          <li key={date.key} className="flex items-center gap-2">
            <label className="sr-only" htmlFor={`custom-date-${date.key}`}>
              {t("customDateLabel", { number: index + 1 })}
            </label>
            <Input
              id={`custom-date-${date.key}`}
              name="customDate"
              type="date"
              required
              className="max-w-xs"
              value={date.value}
              onChange={(event) => setDates((list) => list.map((item) => (item.key === date.key ? { ...item, value: event.target.value } : item)))}
            />
            {dates.length > 1 ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setDates((list) => list.filter((item) => item.key !== date.key))}>
                {t("customDateRemove")}
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {dates.length < GROUP_CUSTOM_DATES_MAX ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setDates((list) => [...list, { key: next, value: "" }]);
            setNext((value) => value + 1);
          }}
        >
          {t("customDateAdd")}
        </Button>
      ) : null}
    </fieldset>
  );
}
