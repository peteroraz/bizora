"use client";

import { PAYMENT_ACCOUNT_DELAY_HOURS, type PaymentAccountView } from "@bizora/contracts";
import { Button, Card, FormField, Input, SafeForm, SubmitButton, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatDay } from "../../i18n/format";
import { api } from "../../lib/api";

/**
 * The account customers pay into (ADR-142). Shown on the shop before a customer opens WhatsApp, so someone who takes
 * over the shop's WhatsApp line can't send another. Only the owner sets it. The first shows at once; a change or
 * removal waits 24 hours, can be cancelled meanwhile, and every owner is emailed.
 */
export function PaymentAccountCard() {
  const t = useTranslations("online.payAccount");
  const locale = useFormatLocale();
  const toast = useToast();
  const [view, setView] = useState<PaymentAccountView | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await api("/api/v1/online/payment-account").catch(() => null);
    if (response?.ok) setView((await response.json()).data.paymentAccount as PaymentAccountView);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!view) return null;
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  async function send(path: string, init: RequestInit, done: (data: { outcome?: string; paymentAccount: PaymentAccountView }) => string) {
    setPending(true);
    setError(null);
    const response = await api(path, init).catch(() => null);
    const body = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) return setError(body?.error?.fieldErrors?.[0]?.message ?? body?.error?.message ?? t("failed"));
    setView(body.data.paymentAccount);
    setEditing(false);
    toast.push(done(body.data), "success");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const payload = { bankName: String(form.get("bankName") ?? ""), accountName: String(form.get("accountName") ?? ""), accountNumber: String(form.get("accountNumber") ?? "") };
    void send("/api/v1/online/payment-account", { method: "PUT", body: JSON.stringify(payload) }, (data) =>
      data.outcome === "set" ? t("savedNow") : data.outcome === "started" ? t("savedLater", { hours: PAYMENT_ACCOUNT_DELAY_HOURS }) : data.outcome === "cancelled" ? t("cancelled") : t("unchanged"),
    );
  }

  const { current, pending: waiting } = view;
  return (
    <Card className="space-y-4 p-4" data-testid="payment-account">
      <div>
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {current ? (
        <div className="rounded-card border border-border p-3" data-testid="payment-account-current">
          <p className="text-xs text-muted">{t("customersSee")}</p>
          <p className="font-medium">{current.bankName}</p>
          <p>{current.accountName}</p>
          <p className="font-mono text-lg tracking-wide">{current.accountNumber}</p>
          <p className="text-xs text-muted">{t("since", { day: formatDay(current.since, locale) })}</p>
        </div>
      ) : (
        <p className="rounded-card border border-warning bg-warning-bg p-3 text-sm" data-testid="payment-account-none">
          {t("none")}
        </p>
      )}
      {waiting ? (
        <div className="space-y-2 rounded-card border border-warning bg-warning-bg p-3" data-testid="payment-account-pending">
          <p className="font-medium">{waiting.removal ? t("pendingRemoval", { when: when(waiting.showsFrom) }) : t("pendingChange", { when: when(waiting.showsFrom) })}</p>
          {waiting.removal ? null : <p className="text-sm">{[waiting.bankName, waiting.accountName, waiting.accountNumber].join(" · ")}</p>}
          <p className="text-xs text-muted">{t("pendingBy", { name: waiting.setBy ?? "", when: when(waiting.setAt) })}</p>
          {view.canChange ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => void send("/api/v1/online/payment-account/cancel", { method: "POST", body: "{}" }, () => t("cancelled"))}>
              {t("cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {view.canChange ? (
        editing ? (
          <SafeForm className="space-y-3" pending={pending} onSubmit={onSubmit}>
            <FormField id="pay-bank" label={t("bank")}>
              <Input id="pay-bank" name="bankName" defaultValue={current?.bankName ?? ""} maxLength={120} required autoComplete="off" />
            </FormField>
            <FormField id="pay-name" label={t("accountName")} hint={t("accountNameHint")}>
              <Input id="pay-name" name="accountName" defaultValue={current?.accountName ?? ""} maxLength={160} required autoComplete="off" />
            </FormField>
            <FormField id="pay-number" label={t("accountNumber")}>
              <Input id="pay-number" name="accountNumber" defaultValue={current?.accountNumber ?? ""} inputMode="numeric" maxLength={40} required autoComplete="off" />
            </FormField>
            {current ? <p className="text-sm text-muted">{t("delayNote", { hours: PAYMENT_ACCOUNT_DELAY_HOURS })}</p> : null}
            {error ? (
              <p className="text-sm text-danger" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <SubmitButton pending={pending} pendingLabel={t("saving")}>
                {t("save")}
              </SubmitButton>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t("back")}
              </Button>
            </div>
          </SafeForm>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setEditing(true)}>
              {current ? t("change") : t("set")}
            </Button>
            {current && !waiting?.removal ? (
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => void send("/api/v1/online/payment-account", { method: "DELETE" }, () => t("removeStarted", { hours: PAYMENT_ACCOUNT_DELAY_HOURS }))}>
                {t("remove")}
              </Button>
            ) : null}
          </div>
        )
      ) : (
        <p className="text-sm text-muted">{t("ownerOnly")}</p>
      )}
      {error && !editing ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <p className="text-xs text-muted">{t("tip")}</p>
    </Card>
  );
}
