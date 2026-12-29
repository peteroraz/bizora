"use client";

import { type CollectionHolder, type CollectionMethod, type CollectionPays, COLLECTION_METHODS, defaultHolder, parseAmount } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Select, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency } from "@/i18n/format";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { useMe } from "../../../../me-context";
import { GroupOffline, type Member, useGroup } from "../../../group-data";

/**
 * Record a contribution (ADR-136): the member, the amount, cash, transfer or POS, the day, a reference, and where the
 * money is now. With no network it is kept on the phone and sent when the network is back, once. It waits to be
 * checked by someone else; only then does it count. When the member owes a penalty, the collector says whether the
 * money is for their rounds or the penalty (ADR-137).
 */
function RecordContribution() {
  const { id } = useParams<{ id: string }>();
  const preselected = useSearchParams().get("member");
  const t = useTranslations("me.groups.collections");
  const groups = useTranslations("me.groups");
  const me = useMe();
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [recordId, setRecordId] = useState(() => crypto.randomUUID());
  const [memberId, setMemberId] = useState(preselected ?? "");
  const [method, setMethod] = useState<CollectionMethod>("cash");
  const [heldBy, setHeldBy] = useState<CollectionHolder | null>(null);
  const [pays, setPays] = useState<CollectionPays>("rounds");
  const [penaltiesOwed, setPenaltiesOwed] = useState<Map<string, bigint>>(new Map());
  const [photo, setPhoto] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; kept: boolean } | null>(null);

  useEffect(() => {
    void api(`/api/v1/groups/${id}/members`)
      .then(async (response) => (response.ok ? setMembers(((await response.json()).data.items as Member[]).filter((member) => member.status !== "left").sort((a, b) => a.memberNo - b.memberNo)) : setMembers([])))
      .catch(() => setMembers([]));
    // What each member owes in penalties, so the money can go to the penalty when they say so.
    void api(`/api/v1/groups/${id}/penalties`)
      .then(async (response) => {
        if (!response.ok) return;
        const owed = new Map<string, bigint>();
        for (const item of (await response.json()).data.items as { member: { id: string }; status: string; dueMinor: string }[]) {
          if (item.status === "owed") owed.set(item.member.id, (owed.get(item.member.id) ?? 0n) + BigInt(item.dueMinor));
        }
        setPenaltiesOwed(owed);
      })
      .catch(() => undefined);
  }, [id]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reload()} />;
  if (view === "missing" || !view.group.permissions.includes("coop.collect")) {
    return (
      <Card className="space-y-3">
        <p>{groups("missing")}</p>
        <Link href="/me/groups" className={buttonVariants({ variant: "secondary" })}>
          {groups("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const isCollector = group.role === "collector";
  const where = heldBy ?? defaultHolder(method, isCollector);
  const chosen = members?.find((member) => member.id === memberId) ?? null;
  const roundAmount = chosen?.contributionMinor ?? view.rules?.rules.contributionMinor ?? null;
  const penaltyOwed = chosen ? (penaltiesOwed.get(chosen.id) ?? 0n) : 0n;
  const paysNow: CollectionPays = penaltyOwed > 0n ? pays : "rounds";

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const amount = parseAmount(String(form.get("amount") ?? ""), group.currency);
    if (!memberId) return setError(t("pickMember"));
    if (!amount || amount <= 0n) return setError(t("badAmount"));
    setPending(true);
    setError(null);
    setDone(null);
    let evidenceId: string | null = null;
    if (photo) {
      const uploaded = await api(`/api/v1/spaces/${id}/evidence`, { method: "POST", body: photo, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(photo.name.slice(0, 200)) } }, { waitMs: 60_000 }).catch(() => null);
      const body = await uploaded?.json().catch(() => null);
      if (!uploaded?.ok) {
        setPending(false);
        return setError(uploaded ? (body?.error?.message ?? t("photoFailed")) : t("photoOffline"));
      }
      evidenceId = body.data.evidence.id;
    }
    const payload = {
      id: recordId,
      memberId,
      amountMinor: amount.toString(),
      method,
      receivedOn: String(form.get("receivedOn")),
      reference: String(form.get("reference") ?? "").trim() || null,
      heldBy: where,
      ...(paysNow === "penalties" ? { pays: paysNow } : {}),
      ...(evidenceId ? { evidenceId } : {}),
    };
    const name = chosen ? `${groups("members.number", { no: chosen.memberNo })} ${chosen.name}` : "";
    const response = await api(`/api/v1/groups/${id}/collections`, { method: "POST", body: JSON.stringify(payload) }).catch(() => null);
    if (!response || response.status >= 500) {
      // No network: kept on this phone and sent when it is back (the same id is saved once).
      const kept = await keep({ id: recordId, userId: me.user.id, spaceId: id, target: "group", bookName: group.name, currency: group.currency, personName: chosen?.name ?? null, payload }).catch(() => null);
      setPending(false);
      if (!kept) return setError(t("failed"));
      setDone({ text: t("kept", { amount: formatCurrency(amount, group.currency, locale), name }), kept: true });
    } else {
      const body = await response.json().catch(() => null);
      setPending(false);
      if (!response.ok) return setError(body?.error?.message ?? t("failed"));
      setDone({ text: t("recorded", { amount: formatCurrency(amount, group.currency, locale), name }), kept: false });
    }
    // Ready for the next member: a new id, the same day and method.
    setRecordId(crypto.randomUUID());
    setMemberId("");
    setPays("rounds");
    setPhoto(null);
    (formElement.elements.namedItem("amount") as HTMLInputElement).value = "";
    (formElement.elements.namedItem("reference") as HTMLInputElement).value = "";
  }

  return (
    <>
      <Link href={`/me/groups/${id}`} className="text-sm text-primary underline-offset-2 hover:underline">
        {groups("members.back", { name: group.name })}
      </Link>
      <PageHeader title={t("record")} description={t("recordLead")} />
      {done ? (
        <Card className="space-y-2 border-success" role="status" data-testid="collection-done">
          <p className="font-medium">{done.text}</p>
          <p className="text-sm text-muted">{done.kept ? t("keptLead") : t("recordedLead")}</p>
          <Link href={`/me/groups/${id}/collections?mine=1`} className="text-sm text-primary underline-offset-2 hover:underline">
            {t("seeMine")}
          </Link>
        </Card>
      ) : null}
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
          <FormField id="collection-member" label={t("member")}>
            {members === null ? (
              <Skeleton className="h-11 w-full" />
            ) : (
              <Select id="collection-member" value={memberId} onChange={(event) => setMemberId(event.target.value)} required>
                <option value="">{t("pickMember")}</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {groups("members.number", { no: member.memberNo })} {member.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {penaltyOwed > 0n ? (
            <fieldset className="space-y-2" data-testid="collection-pays">
              <legend className="text-sm font-medium">{t("paysLabel")}</legend>
              {(["rounds", "penalties"] as const).map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="pays" value={value} checked={pays === value} onChange={() => setPays(value)} />
                  {value === "rounds" ? t("paysRounds") : t("paysPenalty", { amount: formatCurrency(penaltyOwed, group.currency, locale) })}
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="collection-amount" label={t("amount", { currency: group.currency })} hint={roundAmount ? t("roundAmount", { amount: formatCurrency(BigInt(roundAmount), group.currency, locale) }) : undefined}>
              <Input id="collection-amount" name="amount" inputMode="decimal" autoComplete="off" required />
            </FormField>
            <FormField id="collection-method" label={t("method")}>
              <Select
                id="collection-method"
                value={method}
                onChange={(event) => {
                  setMethod(event.target.value as CollectionMethod);
                  setHeldBy(null);
                }}
              >
                {COLLECTION_METHODS.map((value) => (
                  <option key={value} value={value}>
                    {t(`methods.${value}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="collection-day" label={t("receivedOn")}>
              <Input id="collection-day" name="receivedOn" type="date" defaultValue={view.today} max={view.today} required />
            </FormField>
            <FormField id="collection-where" label={t("heldBy")}>
              <Select id="collection-where" value={where} onChange={(event) => setHeldBy(event.target.value as CollectionHolder)}>
                {isCollector ? <option value="collector">{t("holders.collector")}</option> : null}
                <option value="treasurer">{t("holders.treasurer")}</option>
                <option value="bank">{t("holders.bank")}</option>
              </Select>
            </FormField>
            <FormField id="collection-reference" label={t("reference")} hint={t("referenceHint")}>
              <Input id="collection-reference" name="reference" maxLength={80} autoComplete="off" />
            </FormField>
            <FormField id="collection-photo" label={t("photo")} hint={t("photoHint")}>
              <Input id="collection-photo" type="file" accept="image/*,application/pdf" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
            </FormField>
          </div>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("saving")}>
              {t("save")}
            </SubmitButton>
            <Link href={`/me/groups/${id}/collections?mine=1`} className={buttonVariants({ variant: "ghost" })}>
              {t("seeMine")}
            </Link>
          </div>
        </SafeForm>
      </Card>
      <p className="text-sm text-muted">{t("checkedBySomeoneElse")}</p>
    </>
  );
}

export default function RecordContributionPage() {
  return (
    <Suspense>
      <RecordContribution />
    </Suspense>
  );
}
