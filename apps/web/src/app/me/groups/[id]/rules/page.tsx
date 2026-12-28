"use client";

import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "../../../../../lib/api";
import { GroupOffline, useGroup } from "../../group-data";
import { readRules, RulesFields } from "../../rules-fields";

/**
 * Change a group's rules (ADR-131): new rules from a date, today or later. What applied before stays on record, and
 * past rounds keep the rules they ran under. Only the owner; Bukzora asks them to confirm it's them.
 */
export default function GroupRulesPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const router = useRouter();
  const { view, reload } = useGroup(id);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reload()} />;
  if (view === "missing" || !view.group.permissions.includes("coop.rules.manage")) {
    return (
      <Card className="space-y-3">
        <p>{t("missing")}</p>
        <Link href={`/me/groups/${id}`} className={buttonVariants({ variant: "secondary" })}>
          {t("back")}
        </Link>
      </Card>
    );
  }
  const { group, today } = view;
  // The newest version is the one a change builds on, even if it starts later.
  const latest = view.versions[0] ?? view.rules;
  const earliest = latest && latest.effectiveFrom > today ? latest.effectiveFrom : today;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setError(null);
    const read = readRules(form, group.kind, group.currency);
    if ("field" in read) {
      setError(t(`form.problems.${read.field}`));
      return;
    }
    setPending(true);
    const response = await api(`/api/v1/groups/${id}/rules`, { method: "POST", body: JSON.stringify({ effectiveFrom: form.get("effectiveFrom"), rules: read.rules }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("change.failed"));
      return;
    }
    router.push(`/me/groups/${id}`);
  }

  return (
    <>
      <PageHeader title={t("change.title")} description={t("change.lead")} />
      <Card>
        <SafeForm className="space-y-6" pending={pending} onSubmit={onSubmit}>
          <FormField id="group-effective" label={t("change.effectiveFrom")} hint={t("change.effectiveHint")}>
            <Input id="group-effective" name="effectiveFrom" type="date" required min={earliest} defaultValue={earliest} />
          </FormField>
          {latest ? <RulesFields kind={group.kind} currency={group.currency} defaults={latest.rules} /> : null}
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("change.pending")}>
              {t("change.submit")}
            </SubmitButton>
            <Link href={`/me/groups/${id}`} className={buttonVariants({ variant: "ghost" })}>
              {t("new.cancel")}
            </Link>
          </div>
        </SafeForm>
      </Card>
    </>
  );
}
