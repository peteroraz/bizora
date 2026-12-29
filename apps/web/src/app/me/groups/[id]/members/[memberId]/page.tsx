"use client";

import { amountText } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay, formatPhone } from "@/i18n/format";
import { api } from "../../../../../../lib/api";
import { FiveNumbers } from "../../../five-numbers";
import { GroupOffline, type Member, type MemberRounds, type NextOfKin, useGroup } from "../../../group-data";
import { readMemberAmount, statusTone } from "../member-fields";

type MemberView = { member: Member & { nextOfKin?: NextOfKin | null }; keepsPrivateDetails: boolean; canSeePrivate: boolean; rounds: MemberRounds };

/**
 * One member of a group (ADR-132): their number and details, for officers to see. The owner and secretary change
 * them, put them on hold or mark them as left; their records stay. Next of kin only where the group keeps it, for
 * the owner and treasurer.
 */
export default function GroupMemberPage() {
  const { id, memberId } = useParams<{ id: string; memberId: string }>();
  const t = useTranslations("me.groups");
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [data, setData] = useState<MemberView | "missing" | "offline" | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/groups/${id}/members/${memberId}`).catch(() => null);
    setData(!response || response.status >= 500 ? "offline" : response.ok ? ((await response.json()).data as MemberView) : "missing");
  }, [id, memberId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (view === null || data === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline" || data === "offline") {
    return (
      <GroupOffline
        onRetry={() => {
          void reload();
          void load();
        }}
      />
    );
  }
  if (view === "missing" || data === "missing") {
    return (
      <Card className="space-y-3">
        <p>{t("members.missing")}</p>
        <Link href={`/me/groups/${id}/members`} className={buttonVariants({ variant: "secondary" })}>
          {t("members.backToList")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const { member } = data;
  const manage = group.permissions.includes("coop.members.manage");
  // What a member pays and their payout place are the owner's to set (ADR-133).
  const moneyTerms = group.permissions.includes("coop.rules.manage");
  const editPrivate = manage && data.keepsPrivateDetails && data.canSeePrivate;

  async function change(body: Record<string, unknown>, key: string, message: string) {
    setPending(key);
    setError(null);
    setSaved(null);
    const response = await api(`/api/v1/groups/${id}/members/${memberId}`, { method: "PATCH", body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(null);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("members.saveFailed"));
      return;
    }
    setData(payload.data as MemberView);
    setSaved(message);
  }

  function onDetails(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const own = moneyTerms ? readMemberAmount(form, group.currency) : null;
    if (own === false) {
      setError(t("members.badAmount"));
      return;
    }
    const position = String(form.get("payoutPosition") ?? "").trim();
    void change(
      {
        name: form.get("name"),
        phone: String(form.get("phone") ?? "").trim() || null,
        ...(moneyTerms ? { contributionMinor: own } : {}),
        ...(moneyTerms && group.kind === "rotating" ? { payoutPosition: position ? Number(position) : null } : {}),
      },
      "details",
      t("members.saved"),
    );
  }

  function onNextOfKin(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const name = String(form.get("kinName") ?? "").trim();
    void change(
      { nextOfKin: name ? { name, phone: String(form.get("kinPhone") ?? "").trim() || null, relationship: String(form.get("kinRelationship") ?? "").trim() || null } : null },
      "kin",
      t("members.saved"),
    );
  }

  const facts = [
    [t("members.phone"), member.phone ? formatPhone(member.phone) : t("members.noPhone")],
    [t("members.joinedOn"), formatDay(member.joinedOn, locale)],
    member.leftOn ? [t("members.leftOn"), formatDay(member.leftOn, locale)] : null,
    [t("members.ownAmountLabel"), member.contributionMinor ? amountText(BigInt(member.contributionMinor), group.currency) : t("members.groupAmount")],
    group.kind === "rotating" ? [t("members.payoutPosition"), member.payoutPosition ? String(member.payoutPosition) : t("members.notSet")] : null,
    [t("members.account"), member.linked ? t("members.linked") : t("members.notLinked")],
  ].filter(Boolean) as [string, string][];

  return (
    <>
      <Link href={`/me/groups/${id}/members`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("members.backToList")}
      </Link>
      <PageHeader title={member.name} description={`${t("members.number", { no: member.memberNo })} · ${group.name}`} />
      <p>
        <Badge tone={statusTone[member.status]} data-testid="member-status">
          {t(`members.statuses.${member.status}`)}
        </Badge>
      </p>
      <Card>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="space-y-2" data-testid="member-rounds">
        <p className="font-medium">{t("rounds.memberTitle")}</p>
        <FiveNumbers numbers={data.rounds} currency={group.currency} testId="member-numbers" />
        {BigInt(data.rounds.penaltiesOwedMinor ?? "0") > 0n ? (
          <p className="text-sm text-warning" data-testid="member-penalties">
            <Link href={`/me/groups/${id}/penalties?tab=owed&memberId=${member.id}`} className="underline-offset-2 hover:underline">
              {t("penalties.memberOwes", { amount: formatCurrency(BigInt(data.rounds.penaltiesOwedMinor), group.currency, locale) })}
            </Link>
          </p>
        ) : null}
        {data.rounds.next && member.status !== "left" ? (
          <p className="text-sm">{t("rounds.nextOne", { number: data.rounds.next.number, date: formatDay(data.rounds.next.dueOn, locale) })}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {group.permissions.includes("coop.collect") ? (
            <Link href={`/me/groups/${id}/collections/new?member=${member.id}`} className={buttonVariants({ size: "sm" })}>
              {t("collections.record")}
            </Link>
          ) : null}
          <Link href={`/me/groups/${id}/collections?memberId=${member.id}&status=verified`} className={buttonVariants({ size: "sm", variant: "secondary" })}>
            {t("collections.theirs")}
          </Link>
        </div>
      </Card>

      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p className="text-sm text-success" role="status">
          {saved}
        </p>
      ) : null}

      {manage ? (
        <section className="space-y-2" aria-labelledby="member-status-actions">
          <h2 id="member-status-actions" className="text-lg font-semibold">
            {t("members.statusTitle")}
          </h2>
          <Card className="space-y-3">
            <p className="text-sm text-muted">{t("members.statusLead")}</p>
            <div className="flex flex-wrap gap-2">
              {member.status !== "active" ? (
                <Button variant="secondary" disabled={pending !== null} onClick={() => void change({ status: "active" }, "status", t("members.nowActive"))}>
                  {member.status === "left" ? t("members.rejoin") : t("members.endHold")}
                </Button>
              ) : (
                <Button variant="outline" disabled={pending !== null} onClick={() => void change({ status: "on_hold" }, "status", t("members.nowOnHold"))}>
                  {t("members.hold")}
                </Button>
              )}
              {member.status !== "left" ? (
                <Button variant="outline" disabled={pending !== null} onClick={() => void change({ status: "left" }, "status", t("members.nowLeft"))}>
                  {t("members.leave")}
                </Button>
              ) : null}
            </div>
          </Card>
        </section>
      ) : null}

      {manage ? (
        <section className="space-y-2" aria-labelledby="member-details">
          <h2 id="member-details" className="text-lg font-semibold">
            {t("members.detailsTitle")}
          </h2>
          <Card>
            <SafeForm className="space-y-4" pending={pending === "details"} onSubmit={onDetails}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="edit-name" label={t("members.name")}>
                  <Input id="edit-name" name="name" maxLength={120} required autoComplete="off" defaultValue={member.name} />
                </FormField>
                <FormField id="edit-phone" label={t("members.phone")} hint={t("members.phoneHint")}>
                  <Input id="edit-phone" name="phone" type="tel" inputMode="tel" maxLength={32} autoComplete="off" defaultValue={formatPhone(member.phone)} />
                </FormField>
                {moneyTerms && group.kind === "rotating" ? (
                  <FormField id="edit-position" label={t("members.payoutPosition")} hint={t("members.payoutPositionHint")}>
                    <Input id="edit-position" name="payoutPosition" type="number" min={1} max={1000} inputMode="numeric" defaultValue={member.payoutPosition ?? ""} />
                  </FormField>
                ) : null}
                {moneyTerms ? (
                  <FormField id="edit-amount" label={t("members.ownAmount", { currency: group.currency })} hint={t("members.ownAmountHint")}>
                    <Input id="edit-amount" name="contribution" inputMode="decimal" autoComplete="off" defaultValue={member.contributionMinor ? amountText(BigInt(member.contributionMinor), group.currency) : ""} />
                  </FormField>
                ) : null}
              </div>
              <SubmitButton pending={pending === "details"} pendingLabel={t("members.saving")}>
                {t("members.save")}
              </SubmitButton>
            </SafeForm>
          </Card>
        </section>
      ) : null}

      {data.keepsPrivateDetails && data.canSeePrivate ? (
        <section className="space-y-2" aria-labelledby="member-kin">
          <h2 id="member-kin" className="text-lg font-semibold">
            {t("members.kinTitle")}
          </h2>
          <Card className="space-y-3" data-testid="member-kin">
            <p className="text-sm text-muted">{t("members.kinLead")}</p>
            {editPrivate ? (
              <SafeForm className="space-y-4" pending={pending === "kin"} onSubmit={onNextOfKin}>
                <div className="grid gap-4 sm:grid-cols-3">
                  <FormField id="kin-name" label={t("members.kinName")}>
                    <Input id="kin-name" name="kinName" maxLength={120} autoComplete="off" defaultValue={member.nextOfKin?.name ?? ""} />
                  </FormField>
                  <FormField id="kin-phone" label={t("members.phone")}>
                    <Input id="kin-phone" name="kinPhone" type="tel" inputMode="tel" maxLength={32} autoComplete="off" defaultValue={member.nextOfKin?.phone ?? ""} />
                  </FormField>
                  <FormField id="kin-relationship" label={t("members.kinRelationship")}>
                    <Input id="kin-relationship" name="kinRelationship" maxLength={60} autoComplete="off" defaultValue={member.nextOfKin?.relationship ?? ""} />
                  </FormField>
                </div>
                <SubmitButton pending={pending === "kin"} pendingLabel={t("members.saving")}>
                  {t("members.saveKin")}
                </SubmitButton>
              </SafeForm>
            ) : member.nextOfKin ? (
              <p>{[member.nextOfKin.name, member.nextOfKin.relationship, member.nextOfKin.phone].filter(Boolean).join(" · ")}</p>
            ) : (
              <p className="text-sm">{t("members.noKin")}</p>
            )}
          </Card>
        </section>
      ) : null}
    </>
  );
}
