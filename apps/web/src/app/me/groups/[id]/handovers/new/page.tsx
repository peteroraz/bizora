"use client";

import { type HandoverTo, handoverFromFor, HANDOVER_TO, parseAmount } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Select, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency } from "@/i18n/format";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { useMe } from "../../../../me-context";
import { GroupOffline, useGroup } from "../../../group-data";

/**
 * Hand over money (ADR-141): a collector's cash to the treasurer or the bank, or the treasurer's cash to the bank. The
 * form says what the records say they hold. With no network it is kept on the phone and sent when the network is back,
 * once. Someone else confirms it; only then does the money move in the group's books.
 */
function RecordHandover() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations("me.groups.handovers");
  const groups = useTranslations("me.groups");
  const me = useMe();
  const locale = useFormatLocale();
  const { view, reload } = useGroup(id);
  const [holding, setHolding] = useState<bigint | null>(null);
  const [recordId, setRecordId] = useState(() => crypto.randomUUID());
  const [chosenTo, setChosenTo] = useState<HandoverTo>("treasurer");
  const [photo, setPhoto] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ text: string; kept: boolean } | null>(null);

  const loadHolding = () =>
    void api(`/api/v1/groups/${id}/handovers?mine=1`)
      .then(async (response) => {
        if (!response.ok) return;
        const mine = (await response.json()).data.mine as { holdingMinor: string } | null;
        setHolding(mine ? BigInt(mine.holdingMinor) : null);
      })
      .catch(() => undefined);
  useEffect(loadHolding, [id]);

  if (view === null) return <Skeleton className="h-60 w-full" />;
  if (view === "offline") return <GroupOffline onRetry={() => void reload()} />;
  const from = view !== "missing" ? handoverFromFor(view.group.role) : null;
  if (view === "missing" || !from || !view.group.permissions.includes("coop.collect")) {
    return (
      <Card className="space-y-3">
        <p>{view === "missing" ? groups("missing") : t("notAllowed")}</p>
        <Link href="/me/groups" className={buttonVariants({ variant: "secondary" })}>
          {groups("back")}
        </Link>
      </Card>
    );
  }
  const { group } = view;
  const to: HandoverTo = from === "treasurer" ? "bank" : chosenTo;
  const money = (minor: bigint) => formatCurrency(minor, group.currency, locale);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const amount = parseAmount(String(form.get("amount") ?? ""), group.currency);
    if (!amount || amount <= 0n) return setError(t("badAmount"));
    if (holding !== null && amount > holding) return setError(t("tooMuch", { amount: money(holding) }));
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
      from: from!,
      to,
      amountMinor: amount.toString(),
      handedOn: String(form.get("handedOn")),
      reference: String(form.get("reference") ?? "").trim() || null,
      ...(evidenceId ? { evidenceId } : {}),
    };
    const where = t(`toNames.${to}`);
    const response = await api(`/api/v1/groups/${id}/handovers`, { method: "POST", body: JSON.stringify(payload) }).catch(() => null);
    if (!response || response.status >= 500) {
      // No network: kept on this phone and sent when it is back (the same id is saved once).
      const kept = await keep({ id: recordId, userId: me.user.id, spaceId: id, target: "handover", bookName: group.name, currency: group.currency, personName: where, payload }).catch(() => null);
      setPending(false);
      if (!kept) return setError(t("failed"));
      setDone({ text: t("kept", { amount: money(amount), to: where }), kept: true });
    } else {
      const body = await response.json().catch(() => null);
      setPending(false);
      if (!response.ok) return setError(body?.error?.message ?? t("failed"));
      setDone({ text: t("recorded", { amount: money(amount), to: where }), kept: false });
      loadHolding();
    }
    setRecordId(crypto.randomUUID());
    setPhoto(null);
    (formElement.elements.namedItem("amount") as HTMLInputElement).value = "";
    (formElement.elements.namedItem("reference") as HTMLInputElement).value = "";
  }

  return (
    <>
      <Link href={`/me/groups/${id}/handovers`} className="text-sm text-primary underline-offset-2 hover:underline">
        {t("title")}
      </Link>
      <PageHeader title={t("record")} description={t("recordLead")} />
      {done ? (
        <Card className="space-y-2 border-success" role="status" data-testid="handover-done">
          <p className="font-medium">{done.text}</p>
          <p className="text-sm text-muted">{done.kept ? t("keptLead") : t("recordedLead")}</p>
          <Link href={`/me/groups/${id}/handovers?mine=1`} className="text-sm text-primary underline-offset-2 hover:underline">
            {t("tabs.mine")}
          </Link>
        </Card>
      ) : null}
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
          <p className="text-sm">
            <span className="text-muted">{t("from")}: </span>
            <span className="font-medium">{t(`fromPlaces.${from}`)}</span>
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="handover-to" label={t("to")}>
              <Select id="handover-to" value={to} disabled={from === "treasurer"} onChange={(event) => setChosenTo(event.target.value as HandoverTo)}>
                {HANDOVER_TO.filter((value) => from === "collector" || value === "bank").map((value) => (
                  <option key={value} value={value}>
                    {t(`toPlaces.${value}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField
              id="handover-amount"
              label={t("amount", { currency: group.currency })}
              hint={holding === null ? undefined : holding > 0n ? t("holdingHint", { amount: money(holding) }) : t("holdingNone")}
            >
              <Input id="handover-amount" name="amount" inputMode="decimal" autoComplete="off" required />
            </FormField>
            <FormField id="handover-day" label={t("handedOn")}>
              <Input id="handover-day" name="handedOn" type="date" defaultValue={view.today} max={view.today} required />
            </FormField>
            <FormField id="handover-reference" label={t("reference")} hint={t("referenceHint")}>
              <Input id="handover-reference" name="reference" maxLength={80} autoComplete="off" />
            </FormField>
            <FormField id="handover-photo" label={t("photo")} hint={t("photoHint")}>
              <Input id="handover-photo" type="file" accept="image/*,application/pdf" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} />
            </FormField>
          </div>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <SubmitButton pending={pending} pendingLabel={t("saving")}>
            {t("save")}
          </SubmitButton>
        </SafeForm>
      </Card>
      <p className="text-sm text-muted">{t("onlyConfirmed")}</p>
    </>
  );
}

export default function RecordHandoverPage() {
  return (
    <Suspense>
      <RecordHandover />
    </Suspense>
  );
}
