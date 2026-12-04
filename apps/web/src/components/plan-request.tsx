"use client";

import { Button, Card, FormField, Input, Select, Textarea, useToast } from "@bizora/ui";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCount, formatCurrency, formatDay } from "../i18n/format";
import { api } from "../lib/api";

type Option = { code: string; name: string; description: string | null; limits: { maxBranches: number; maxStaff: number; maxDevices: number; aiDailyReads: number } };
type Current = {
  request: { id: string; reference: string; status: "open" | "offered" | "paid_claimed"; planName: string | null; months: number | null; note: string | null; paidNote: string | null } | null;
  offer: { planName: string; months: number; currency: string; priceMinor: string; validUntil: string; expired: boolean; message: string | null } | null;
  pay: { bankName: string | null; accountName: string | null; accountNumber: string | null; note: string | null; reference: string } | null;
};

const LENGTHS = [1, 3, 6, 12] as const;

/**
 * Asking Bizora to upgrade or renew (ADR-088): say what you need, get Bizora's offer and where to pay, then tell
 * Bizora you have paid. Bizora switches the plan on once the money arrives.
 */
export function PlanRequest({ onChanged }: { onChanged?: () => void }) {
  const t = useTranslations("planRequest");
  const locale = useLocale();
  const toast = useToast();
  const [current, setCurrent] = useState<Current | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [asking, setAsking] = useState(false);
  const [form, setForm] = useState({ planCode: "", months: "", note: "" });
  const [paidNote, setPaidNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [mine, list] = await Promise.all([api("/api/v1/plan/request"), api("/api/v1/plan/options")]);
    if (mine.ok) setCurrent((await mine.json()).data);
    if (list.ok) setOptions((await list.json()).data.items);
  }, []);

  useEffect(() => {
    void load().catch(() => setCurrent({ request: null, offer: null, pay: null }));
  }, [load]);

  async function post(path: string, body: unknown, done: string) {
    setBusy(true);
    setProblem(null);
    try {
      const response = await api(path, { method: "POST", body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setProblem(payload?.error?.message ?? t("failed"));
        return;
      }
      setCurrent(payload.data);
      setAsking(false);
      toast.push(done, "success");
      onChanged?.();
    } catch {
      setProblem(t("offline"));
    } finally {
      setBusy(false);
    }
  }

  if (!current) return null;
  const { request, offer, pay } = current;

  if (!request) {
    return (
      <Card className="space-y-3" data-testid="plan-request">
        <h2 className="text-base font-semibold">{t("askTitle")}</h2>
        <p className="text-sm text-muted">{t("askLead")}</p>
        {asking ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void post(
                "/api/v1/plan/request",
                { ...(form.planCode ? { planCode: form.planCode } : {}), ...(form.months ? { months: Number(form.months) } : {}), ...(form.note.trim() ? { note: form.note.trim() } : {}) },
                t("asked"),
              );
            }}
          >
            {options.length > 0 ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t("whichPlan")}</legend>
                {options.map((option) => (
                  <label key={option.code} className="flex cursor-pointer gap-3 rounded-control border border-border p-3 has-[:checked]:border-primary">
                    <input type="radio" name="plan" value={option.code} checked={form.planCode === option.code} onChange={() => setForm({ ...form, planCode: option.code })} className="mt-1" />
                    <span>
                      <span className="block font-medium">{option.name}</span>
                      <span className="block text-sm text-muted">
                        {t("allows", {
                          shops: formatCount(option.limits.maxBranches, locale),
                          staff: formatCount(option.limits.maxStaff, locale),
                          phones: formatCount(option.limits.maxDevices, locale),
                          reads: formatCount(option.limits.aiDailyReads, locale),
                        })}
                      </span>
                      {option.description ? <span className="block text-sm text-muted">{option.description}</span> : null}
                    </span>
                  </label>
                ))}
                <label className="flex cursor-pointer gap-3 rounded-control border border-border p-3 has-[:checked]:border-primary">
                  <input type="radio" name="plan" value="" checked={form.planCode === ""} onChange={() => setForm({ ...form, planCode: "" })} className="mt-1" />
                  <span className="font-medium">{t("notSure")}</span>
                </label>
              </fieldset>
            ) : null}
            <FormField id="plan-request-months" label={t("howLong")}>
              <Select id="plan-request-months" value={form.months} onChange={(event) => setForm({ ...form, months: event.target.value })}>
                <option value="">{t("notSure")}</option>
                {LENGTHS.map((months) => (
                  <option key={months} value={months}>
                    {t("months", { count: months })}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="plan-request-note" label={t("note")} hint={t("noteHint")}>
              <Textarea id="plan-request-note" rows={3} maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
            </FormField>
            {problem ? (
              <p className="text-sm text-danger" role="alert">
                {problem}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy} data-testid="send-plan-request">
                {t("send")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button onClick={() => setAsking(true)} data-testid="ask-upgrade">
            {t("ask")}
          </Button>
        )}
      </Card>
    );
  }

  return (
    <Card className="space-y-3" data-testid="plan-request">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{t("yourRequest", { reference: request.reference })}</h2>
        <p className="text-sm text-muted" data-testid="plan-request-status">
          {t(`status.${request.status}`)}
        </p>
      </div>
      {!offer ? <p className="text-sm">{t("waiting")}</p> : null}
      {offer ? (
        <div className="space-y-3" data-testid="plan-offer">
          <div className="rounded-control border border-border p-3">
            <p className="font-semibold">{t("offerLine", { plan: offer.planName, count: offer.months })}</p>
            <p className="text-2xl font-semibold tabular-nums">{formatCurrency(BigInt(offer.priceMinor), offer.currency, locale)}</p>
            <p className={`text-sm ${offer.expired ? "font-medium text-danger" : "text-muted"}`}>
              {offer.expired ? t("offerEnded", { date: formatDay(offer.validUntil, locale) }) : t("offerValid", { date: formatDay(offer.validUntil, locale) })}
            </p>
            {offer.message ? <p className="mt-2 text-sm">{offer.message}</p> : null}
          </div>
          {pay && !offer.expired && request.status === "offered" ? (
            <div className="space-y-1 text-sm" data-testid="plan-pay">
              <p className="font-medium">{t("howToPay")}</p>
              {pay.bankName && pay.accountNumber ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="text-muted">{t("bank")}</dt>
                  <dd>{pay.bankName}</dd>
                  <dt className="text-muted">{t("accountName")}</dt>
                  <dd>{pay.accountName}</dd>
                  <dt className="text-muted">{t("accountNumber")}</dt>
                  <dd className="font-semibold tabular-nums">{pay.accountNumber}</dd>
                  <dt className="text-muted">{t("description")}</dt>
                  <dd className="font-semibold">{pay.reference}</dd>
                </dl>
              ) : (
                <p>{t("noBank")}</p>
              )}
              {pay.note ? <p className="text-muted">{pay.note}</p> : null}
            </div>
          ) : null}
          {request.status === "offered" && !offer.expired ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void post("/api/v1/plan/request/paid", paidNote.trim() ? { note: paidNote.trim() } : {}, t("paidSent"));
              }}
            >
              <FormField id="plan-paid-note" label={t("paidNote")}>
                <Input id="plan-paid-note" maxLength={300} value={paidNote} onChange={(event) => setPaidNote(event.target.value)} />
              </FormField>
              <Button type="submit" disabled={busy} data-testid="plan-paid">
                {t("paid")}
              </Button>
            </form>
          ) : null}
          {request.status === "paid_claimed" ? <p className="text-sm">{t("checking")}</p> : null}
          {offer.expired && request.status !== "paid_claimed" ? <p className="text-sm">{t("askAgain")}</p> : null}
        </div>
      ) : null}
      {problem ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {request.status !== "paid_claimed" ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void post("/api/v1/plan/request/cancel", {}, t("cancelled"))}>
          {t("cancelRequest")}
        </Button>
      ) : null}
    </Card>
  );
}
