"use client";

import { buttonVariants, Card, Checkbox, FormField, Input, PageHeader, SafeForm, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "../../../../../lib/api";
import { GroupOffline, useGroup } from "../../group-data";
import { ProfileFields, readProfile } from "../../profile-fields";

/** A group's details (ADR-131): name and profile, for the owner and the secretary. */
export default function GroupSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups");
  const router = useRouter();
  const { view, reload } = useGroup(id);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reload()} />;
  if (view === "missing" || !view.group.permissions.includes("coop.profile.manage")) {
    return (
      <Card className="space-y-3">
        <p>{t("missing")}</p>
        <Link href={`/me/groups/${id}`} className={buttonVariants({ variant: "secondary" })}>
          {t("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  // Keeping next of kin is the owner's call: it is personal information about members (ADR-132).
  const owner = group.role === "owner";

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const response = await api(`/api/v1/groups/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: form.get("name"), ...readProfile(form), showMemberNames: form.get("showMemberNames") === "on", ...(owner ? { keepPrivateDetails: form.get("keepPrivateDetails") === "on" } : {}) }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("settings.failed"));
      return;
    }
    router.push(`/me/groups/${id}`);
  }

  return (
    <>
      <PageHeader title={t("settings.title")} description={group.name} />
      <Card>
        <SafeForm className="space-y-6" pending={pending} onSubmit={onSubmit}>
          <FormField id="group-name" label={t("form.name")}>
            <Input id="group-name" name="name" maxLength={120} required autoComplete="off" defaultValue={group.name} />
          </FormField>
          <ProfileFields label={group.label} defaults={group} />
          <div className="space-y-1">
            <Checkbox name="showMemberNames" label={t("form.showMemberNames")} defaultChecked={group.showMemberNames} />
            <p className="text-sm text-muted">{t("form.showMemberNamesHint")}</p>
          </div>
          {owner ? (
            <div className="space-y-1">
              <Checkbox name="keepPrivateDetails" label={t("form.keepPrivateDetails")} defaultChecked={group.keepPrivateDetails} />
              <p className="text-sm text-muted">{t("form.keepPrivateDetailsHint")}</p>
            </div>
          ) : null}
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("settings.pending")}>
              {t("settings.submit")}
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
