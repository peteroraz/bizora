"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { BILLING_PAYMENT_METHODS, parseAmount, PAYMENT_PROOF_MAX_BYTES } from "@bizora/contracts";
import { Button, Card, Checkbox, FormField, Input, Select, Textarea, useToast } from "@bizora/ui";
import { fitPicture, toBase64 } from "@bizora/ui/picture";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatCount, formatCurrency, formatDay, formatWhen } from "../i18n/format";
import { usePlace } from "../lib/access-context";
import { api } from "../lib/api";

type Price = { months: number; priceMinor: string; currency: string };
type Option = { code: string; name: string; description: string | null; limits: { maxBranches: number; maxStaff: number; maxDevices: number; aiMonthlyCredits: number }; prices: Price[] };
type Status = "open" | "offered" | "paid_claimed" | "payment_recorded";
type Current = {
  request: { id: string; reference: string; status: Status; planName: string | null; months: number | null; priceMinor: string | null; currency: string; note: string | null; sentBackReason: string | null } | null;
  offer: { planName: string; months: number; currency: string; priceMinor: string; validUntil: string; expired: boolean } | null;
  terms: { version: number; paymentConditions: string; refundPolicy: string; accepted: boolean; acceptedAt: string | null; acceptedBy: string | null } | null;
  pay: { bankName: string | null; accountName: string | null; accountNumber: string | null; note: string | null; reference: string } | null;
  evidence: { amountMinor: string; currency: string; method: string; paidOn: string; reference: string | null; status: string; submittedAt: string } | null;
};
type Evidence = { contentType: "image/jpeg" | "image/png" | "application/pdf"; dataBase64: string; name: string };

const EMPTY: Current = { request: null, offer: null, terms: null, pay: null, evidence: null };

function lagosDay(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/**
 * Asking Bukzora to upgrade or renew (ADR-088, ADR-097). The owner picks a plan and a length and sees the price.
 * Bukzora offers exactly that. The owner accepts Bukzora's payment conditions and refund policy, then sees where to
 * pay, and sends what they paid with a photo or PDF. Bukzora checks it and switches the plan on. Nothing here is typed
 * by Bukzora, and nothing the owner sent is changed: Bukzora can only send it back, saying why.
 */
export function PlanRequest({ onChanged }: { onChanged?: () => void }) {
  const t = useTranslations("planRequest");
  const locale = useFormatLocale();
  const place = usePlace();
  const toast = useToast();
  const [current, setCurrent] = useState<Current | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [asking, setAsking] = useState(false);
  const [form, setForm] = useState({ planCode: "", months: 0, note: "" });
  const [agreed, setAgreed] = useState(false);
  const [paid, setPaid] = useState({ amount: "", method: "transfer", paidOn: "", reference: "", note: "" });
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [mine, list] = await Promise.all([api("/api/v1/plan/request"), api("/api/v1/plan/options")]);
    if (mine.ok) setCurrent((await mine.json()).data);
    if (list.ok) setOptions((await list.json()).data.items);
  }, []);

  useEffect(() => {
    void load().catch(() => setCurrent(EMPTY));
  }, [load]);

  async function post(path: string, body: unknown, done: string) {
    setBusy(true);
    setProblem(null);
    try {
      const response = await api(path, { method: "POST", body: JSON.stringify(body) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setProblem(payload?.error?.fields?.[0]?.message ?? payload?.error?.message ?? t("failed"));
        return false;
      }
      setCurrent(payload.data);
      setAsking(false);
      toast.push(done, "success");
      onChanged?.();
      return true;
    } catch {
      setProblem(t("offline"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function chooseEvidence(file: File | undefined) {
    if (!file) return;
    setProblem(null);
    if (file.type === "application/pdf") {
      if (file.size > PAYMENT_PROOF_MAX_BYTES) {
        setProblem(t("pay.fileTooBig"));
        return;
      }
      setEvidence({ contentType: "application/pdf", dataBase64: toBase64(new Uint8Array(await file.arrayBuffer())), name: file.name });
      return;
    }
    // Photos of any size are shrunk on the phone until they fit (ADR-091).
    const fitted = await fitPicture(file, { maxSide: 2000, maxBytes: Math.floor(PAYMENT_PROOF_MAX_BYTES * 0.9) }).catch(() => null);
    if (!fitted || "problem" in fitted) {
      setProblem(t("pay.fileUnreadable"));
      return;
    }
    setEvidence({ contentType: "image/jpeg", dataBase64: fitted.dataBase64, name: file.name });
  }

  if (!current) return null;
  const { request, offer, terms, pay } = current;
  const money = (minor: string | bigint, currency = "NGN") => formatCurrency(BigInt(minor), currency, locale);

  if (!request) {
    const plan = options.find((option) => option.code === form.planCode);
    const price = plan?.prices.find((row) => row.months === form.months);
    return (
      <Card className="space-y-3" data-testid="plan-request">
        <h2 className="text-base font-semibold">{t("askTitle")}</h2>
        <p className="text-sm text-muted">{t("askLead")}</p>
        {asking ? (
          options.length === 0 ? (
            <p className="text-sm">{t("noPlans")}</p>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!price) return;
                void post("/api/v1/plan/request", { planCode: form.planCode, months: form.months, ...(form.note.trim() ? { note: form.note.trim() } : {}) }, t("asked"));
              }}
            >
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t("whichPlan")}</legend>
                {options.map((option) => (
                  <label key={option.code} className="flex cursor-pointer gap-3 rounded-control border border-border p-3 has-[:checked]:border-primary">
                    <input type="radio" name="plan" value={option.code} checked={form.planCode === option.code} onChange={() => setForm({ ...form, planCode: option.code, months: option.prices[0]?.months ?? 0 })} className="mt-1" />
                    <span>
                      <span className="block font-medium">{option.name}</span>
                      <span className="block text-sm text-muted">
                        {t("allows", {
                          shops: formatCount(option.limits.maxBranches, locale),
                          staff: formatCount(option.limits.maxStaff, locale),
                          phones: formatCount(option.limits.maxDevices, locale),
                          credits: formatCount(option.limits.aiMonthlyCredits, locale),
                        })}
                      </span>
                      <span className="block text-sm">{t("from", { price: money(option.prices[0]?.priceMinor ?? "0", option.prices[0]?.currency), count: option.prices[0]?.months ?? 1 })}</span>
                      {option.description ? <span className="block text-sm text-muted">{option.description}</span> : null}
                    </span>
                  </label>
                ))}
              </fieldset>
              {plan ? (
                <fieldset className="space-y-2" data-testid="plan-lengths">
                  <legend className="text-sm font-medium">{t("howLong")}</legend>
                  {plan.prices.map((row) => (
                    <label key={row.months} className="flex cursor-pointer items-center justify-between gap-3 rounded-control border border-border p-3 has-[:checked]:border-primary">
                      <span className="flex items-center gap-3">
                        <input type="radio" name="months" checked={form.months === row.months} onChange={() => setForm({ ...form, months: row.months })} />
                        {t("months", { count: row.months })}
                      </span>
                      <span className="font-semibold tabular-nums">{money(row.priceMinor, row.currency)}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {plan && price ? (
                <p className="rounded-control bg-secondary p-3 text-sm" data-testid="plan-price">
                  {t("youPay", { plan: plan.name, count: price.months, price: money(price.priceMinor, price.currency) })}
                </p>
              ) : null}
              <FormField id="plan-request-note" label={t("note")} hint={t("noteHint")}>
                <Textarea id="plan-request-note" rows={3} maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
              </FormField>
              {problem ? (
                <p className="text-sm text-danger" role="alert">
                  {problem}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy || !price} data-testid="send-plan-request">
                  {t("send")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                  {t("cancel")}
                </Button>
              </div>
            </form>
          )
        ) : (
          <Button onClick={() => setAsking(true)} data-testid="ask-upgrade">
            {t("ask")}
          </Button>
        )}
      </Card>
    );
  }

  const live = offer && !offer.expired && request.status === "offered";
  return (
    <Card className="space-y-4" data-testid="plan-request">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{t("yourRequest", { reference: request.reference })}</h2>
        <p className="text-sm text-muted" data-testid="plan-request-status">
          {t(`status.${request.status}`)}
        </p>
      </div>
      {request.planName && request.months && request.priceMinor ? (
        <p className="text-sm">{t("requestLine", { plan: request.planName, count: request.months, price: money(request.priceMinor, request.currency) })}</p>
      ) : null}
      {request.status === "open" ? <p className="text-sm">{t("waiting")}</p> : null}

      {offer && request.status === "offered" ? (
        <div className="space-y-4" data-testid="plan-offer">
          <div className="rounded-control border border-border p-3">
            <p className="font-semibold">{t("offerLine", { plan: offer.planName, count: offer.months })}</p>
            <p className="text-2xl font-semibold tabular-nums">{money(offer.priceMinor, offer.currency)}</p>
            <p className={`text-sm ${offer.expired ? "font-medium text-danger" : "text-muted"}`}>
              {offer.expired ? t("offerEnded", { date: formatDay(offer.validUntil, locale) }) : t("offerValid", { date: formatDay(offer.validUntil, locale) })}
            </p>
          </div>
          {request.sentBackReason ? (
            <div className="rounded-control border border-warning bg-warning/10 p-3 text-sm" role="alert" data-testid="plan-sent-back">
              <p className="font-medium">{t("sentBack")}</p>
              <p>{request.sentBackReason}</p>
            </div>
          ) : null}
          {offer.expired ? (
            <Button type="button" disabled={busy} onClick={() => void post("/api/v1/plan/request/new-offer", {}, t("newOfferAsked"))}>
              {t("askNewOffer")}
            </Button>
          ) : null}

          {live && terms && !terms.accepted ? (
            <section className="space-y-3" aria-labelledby="plan-terms" data-testid="plan-terms">
              <h3 id="plan-terms" className="font-semibold">
                {t("terms.title")}
              </h3>
              <p className="text-sm text-muted">{t("terms.lead")}</p>
              <div className="space-y-1">
                <h4 className="text-sm font-medium">{t("terms.conditions")}</h4>
                <p className="whitespace-pre-line rounded-control border border-border p-3 text-sm">{terms.paymentConditions}</p>
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-medium">{t("terms.refund")}</h4>
                <div className="max-h-64 overflow-y-auto whitespace-pre-line rounded-control border border-border p-3 text-sm" tabIndex={0} data-testid="plan-refund-policy">
                  {terms.refundPolicy}
                </div>
              </div>
              <Checkbox label={t("terms.agree")} checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} data-testid="plan-terms-agree" />
              <Button type="button" disabled={busy || !agreed} onClick={() => void post("/api/v1/plan/request/terms", { version: terms.version, accept: true }, t("terms.accepted"))}>
                {t("terms.accept")}
              </Button>
            </section>
          ) : null}

          {live && terms?.accepted ? (
            <>
              <p className="text-sm text-muted" data-testid="plan-terms-accepted">
                {t("terms.acceptedOn", { name: terms.acceptedBy ?? "", when: terms.acceptedAt ? formatWhen(terms.acceptedAt, locale, place.timezone) : "" })}
              </p>
              {pay ? (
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
              <form
                className="space-y-3"
                data-testid="plan-payment-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const amountMinor = parseAmount(paid.amount || "", offer.currency);
                  if (!amountMinor || !evidence) return;
                  void post(
                    "/api/v1/plan/request/payment",
                    {
                      amountMinor: amountMinor.toString(),
                      method: paid.method,
                      paidOn: paid.paidOn || lagosDay(place.timezone),
                      ...(paid.reference.trim() ? { reference: paid.reference.trim() } : {}),
                      ...(paid.note.trim() ? { note: paid.note.trim() } : {}),
                      evidence: { contentType: evidence.contentType, dataBase64: evidence.dataBase64 },
                    },
                    t("pay.sent"),
                  );
                }}
              >
                <h3 className="font-semibold">{t("pay.title")}</h3>
                <p className="text-sm text-muted">{t("pay.lead")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField id="plan-paid-amount" label={t("pay.amount")}>
                    <Input id="plan-paid-amount" inputMode="decimal" required value={paid.amount} placeholder={(BigInt(offer.priceMinor) / 100n).toString()} onChange={(event) => setPaid({ ...paid, amount: event.target.value })} />
                  </FormField>
                  <FormField id="plan-paid-method" label={t("pay.method")}>
                    <Select id="plan-paid-method" value={paid.method} onChange={(event) => setPaid({ ...paid, method: event.target.value })}>
                      {BILLING_PAYMENT_METHODS.map((method) => (
                        <option key={method} value={method}>
                          {t(`pay.methods.${method}`)}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField id="plan-paid-on" label={t("pay.paidOn")}>
                    <Input id="plan-paid-on" type="date" required max={lagosDay(place.timezone)} value={paid.paidOn || lagosDay(place.timezone)} onChange={(event) => setPaid({ ...paid, paidOn: event.target.value })} />
                  </FormField>
                  <FormField id="plan-paid-reference" label={t("pay.reference")}>
                    <Input id="plan-paid-reference" maxLength={120} value={paid.reference} onChange={(event) => setPaid({ ...paid, reference: event.target.value })} />
                  </FormField>
                </div>
                <FormField id="plan-paid-note" label={t("pay.note")}>
                  <Input id="plan-paid-note" maxLength={300} value={paid.note} onChange={(event) => setPaid({ ...paid, note: event.target.value })} />
                </FormField>
                <div className="space-y-1">
                  <label htmlFor="plan-paid-evidence" className="block text-sm font-medium">
                    {t("pay.evidence")}
                  </label>
                  <input id="plan-paid-evidence" type="file" accept="image/*,application/pdf" className="block text-sm" onChange={(event) => void chooseEvidence(event.target.files?.[0])} />
                  <p className="text-xs text-muted">{evidence ? t("pay.chosen", { name: evidence.name }) : t("pay.evidenceHint")}</p>
                </div>
                {problem ? (
                  <p className="text-sm text-danger" role="alert">
                    {problem}
                  </p>
                ) : null}
                <Button type="submit" disabled={busy || !evidence || !parseAmount(paid.amount || "", offer.currency)} data-testid="plan-send-payment">
                  {t("pay.send")}
                </Button>
              </form>
            </>
          ) : null}
        </div>
      ) : null}

      {request.status === "paid_claimed" && current.evidence ? (
        <div className="space-y-1 text-sm" data-testid="plan-checking">
          <p>{t("checking")}</p>
          <p className="text-muted">
            {t("youSent", { amount: money(current.evidence.amountMinor, current.evidence.currency), method: t(`pay.methods.${current.evidence.method}`), date: formatDay(current.evidence.paidOn, locale) })}
          </p>
        </div>
      ) : null}
      {request.status === "payment_recorded" ? <p className="text-sm">{t("recorded")}</p> : null}

      {problem && !(live && terms?.accepted) ? (
        <p className="text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}
      {request.status === "open" || request.status === "offered" ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void post("/api/v1/plan/request/cancel", {}, t("cancelled"))}>
          {t("cancelRequest")}
        </Button>
      ) : null}
    </Card>
  );
}
