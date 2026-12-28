"use client";

import { BOOK_CURRENCIES, GROUP_KINDS, GROUP_LABEL_DEFAULTS, GROUP_LABELS, groupKindFor, type GroupKind, type GroupLabel } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Select, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../../../lib/api";
import { useMe } from "../../me-context";
import { ProfileFields, readProfile } from "../profile-fields";
import { readRules, RulesFields } from "../rules-fields";

const today = () => new Intl.DateTimeFormat("en-CA").format(new Date());

/**
 * Start a group (ADR-131): first the kind of group people know (ajo, esusu, daily collection…), which sets how the
 * money works and sensible rules; then its name, profile and rules on one page. The person becomes its owner.
 */
export default function NewGroupPage() {
  const t = useTranslations("me.groups");
  const me = useMe();
  const router = useRouter();
  const [label, setLabel] = useState<GroupLabel | null>(null);
  const [chosenKind, setChosenKind] = useState<GroupKind>("rotating");
  const [currency, setCurrency] = useState("NGN");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const on = me.features.cooperatives;
  useEffect(() => {
    if (!on) router.replace("/me/groups");
  }, [on, router]);
  if (!on) return null;

  if (!label) {
    return (
      <>
        <PageHeader title={t("new.title")} description={t("new.chooseLead")} />
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="group-labels">
          {GROUP_LABELS.map((choice) => (
            <li key={choice}>
              <button type="button" onClick={() => setLabel(choice)} className="h-full w-full rounded-card border border-border bg-card p-4 text-left hover:border-primary hover:bg-secondary">
                <span className="block font-semibold">{t(`labels.${choice}`)}</span>
                <span className="mt-1 block text-sm text-muted">{t(`labelLeads.${choice}`)}</span>
              </button>
            </li>
          ))}
        </ul>
        <Link href="/me/groups" className={buttonVariants({ variant: "ghost" })}>
          {t("new.cancel")}
        </Link>
      </>
    );
  }

  const kind = groupKindFor(label, chosenKind) ?? chosenKind;
  const defaults = GROUP_LABEL_DEFAULTS[label];

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setError(null);
    const read = readRules(form, kind, currency);
    if ("field" in read) {
      setError(t(`form.problems.${read.field}`));
      return;
    }
    setPending(true);
    const response = await api("/api/v1/groups", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name"),
        label,
        ...(label === "other" ? { kind } : {}),
        currency,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos",
        ...readProfile(form),
        rules: read.rules,
      }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("new.failed"));
      return;
    }
    // Straight to inviting the second officer: a group needs one before it records money (ADR-132).
    router.push(`/me/groups/${payload.data.group.id}/officers?first=1`);
  }

  return (
    <>
      <PageHeader title={t("new.titleWith", { label: t(`labels.${label}`) })} description={t(`labelLeads.${label}`)} />
      <Card>
        <SafeForm className="space-y-6" pending={pending} onSubmit={onSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="group-name" label={t("form.name")} hint={t("form.nameHint")}>
              <Input id="group-name" name="name" maxLength={120} required autoComplete="off" />
            </FormField>
            <FormField id="group-currency" label={t("form.currency")}>
              <Select id="group-currency" name="currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
                {BOOK_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </FormField>
            {label === "other" ? (
              <FormField id="group-kind" label={t("form.kind")}>
                <Select id="group-kind" name="kind" value={chosenKind} onChange={(event) => setChosenKind(event.target.value as GroupKind)}>
                  {GROUP_KINDS.map((choice) => (
                    <option key={choice} value={choice}>
                      {t(`kindLeads.${choice}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : (
              <p className="text-sm text-muted sm:col-span-2">{t(`kindLeads.${kind}`)}</p>
            )}
          </div>
          <RulesFields key={kind} kind={kind} currency={currency} defaults={{ frequency: defaults.frequency, startOn: today(), payoutOrder: kind === "rotating" ? "fixed" : null }} />
          <ProfileFields label={label} />
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("new.pending")}>
              {t("new.submit")}
            </SubmitButton>
            <button type="button" className={buttonVariants({ variant: "ghost" })} onClick={() => setLabel(null)}>
              {t("new.back")}
            </button>
          </div>
        </SafeForm>
      </Card>
    </>
  );
}
