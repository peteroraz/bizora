"use client";

import { Button, Card, FormField, Input, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { formatCurrency, formatDay } from "../../i18n/format";
import { useFormatLocale } from "../../i18n/format-locale";

type Snapshot = { senderName: string; recipientLabel: string; amountMinor: string; currency: string; occurredOn: string; referenceLast4: string | null; bank: string | null };
type Peek = { state: "pending" | "answered" | "revoked" | "frozen" | "expired"; snapshot: Snapshot; expiresAt: string; nonce: string; hasReceipt?: boolean; answer: { answer: string; answeredAt: string } | null };
type Answer = "received" | "not_received" | "different_amount" | "other";
const ANSWERS: Answer[] = ["received", "not_received", "different_amount", "other"];

async function call(path: string, body: unknown) {
  const response = await fetch(`/api/v1/public/confirmations/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" }).catch(() => null);
  const payload = response ? await response.json().catch(() => null) : null;
  return { ok: Boolean(response?.ok), status: response?.status ?? 0, payload };
}

/**
 * The recipient's page for a confirmation link (ADR-111). The token is in the part of the link after #, which the
 * browser never sends to a server. No sign-in, and it never asks for a password, a code or money.
 */
export default function ConfirmPage() {
  const t = useTranslations("confirm");
  const locale = useFormatLocale();
  const [token, setToken] = useState<string | null>(null);
  const [link, setLink] = useState<Peek | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [choice, setChoice] = useState<Answer | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [ticked, setTicked] = useState(false);
  const [location, setLocation] = useState<{ lat: number; lng: number; accuracyM: number } | null>(null);
  const [locating, setLocating] = useState<"idle" | "asking" | "denied">("idle");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Answer | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reported, setReported] = useState(false);

  useEffect(() => {
    const found = window.location.hash.replace(/^#/, "").trim();
    if (!found) {
      setProblem(t("missing"));
      return;
    }
    setToken(found);
    void call("peek", { token: found }).then(({ ok, payload }) => {
      if (ok) setLink(payload.data as Peek);
      else setProblem(payload?.error?.message ?? t("notFound"));
    });
  }, [t]);

  const needsName = choice === "received" || choice === "different_amount";
  const ready = choice !== null && (!needsName || (name.trim().length >= 2 && ticked)) && (choice !== "different_amount" || amount.trim()) && (choice !== "other" || note.trim());

  async function send() {
    if (!token || !link || !choice) return;
    setPending(true);
    setError(null);
    const { ok, payload } = await call("answer", {
      token,
      nonce: link.nonce,
      answer: choice,
      ...(choice === "different_amount" ? { amount: amount.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(needsName ? { typedName: name.trim(), ticked } : {}),
      device: { screen: `${window.screen.width}x${window.screen.height}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, language: navigator.language },
      ...(location ? { location } : {}),
    });
    setPending(false);
    if (ok) setDone(choice);
    else setError(payload?.error?.message ?? t("failed"));
  }

  function shareLocation() {
    if (!navigator.geolocation) return setLocating("denied");
    setLocating("asking");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocation({ lat: position.coords.latitude, lng: position.coords.longitude, accuracyM: Math.round(position.coords.accuracy) });
        setLocating("idle");
      },
      () => setLocating("denied"),
      { enableHighAccuracy: false, timeout: 15_000 },
    );
  }

  const snapshot = link?.snapshot;
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-start px-4 py-8 sm:items-center">
      <Card className="w-full space-y-4" data-testid="confirm-page">
        <p className="text-sm text-muted">{t("brand")}</p>
        {problem ? <p className="text-sm text-danger">{problem}</p> : null}
        {!problem && !link ? <p className="text-sm text-muted">{t("loading")}</p> : null}
        {snapshot ? (
          <>
            <h1 className="text-xl font-semibold">{t("title", { recipient: snapshot.recipientLabel })}</h1>
            <p className="text-base" data-testid="confirm-claim">
              {t("claim", { sender: snapshot.senderName, amount: formatCurrency(BigInt(snapshot.amountMinor), snapshot.currency, locale), day: formatDay(snapshot.occurredOn, locale) })}
            </p>
            <ul className="space-y-1 text-sm text-muted">
              {snapshot.bank ? <li>{t("bank", { bank: snapshot.bank })}</li> : null}
              {snapshot.referenceLast4 ? <li>{t("reference", { last4: snapshot.referenceLast4 })}</li> : null}
            </ul>
            {link?.hasReceipt && token ? <SharedReceipt token={token} /> : null}
          </>
        ) : null}

        {link && link.state !== "pending" && !done ? (
          <p className="text-sm" data-testid="confirm-state">
            {link.state === "answered" && link.answer ? t("already", { answer: t(`answers.${link.answer.answer}`) }) : t(`states.${link.state}`)}
          </p>
        ) : null}

        {done ? (
          <div className="space-y-2" data-testid="confirm-done">
            <p className="text-base font-medium">{t("thanks")}</p>
            <p className="text-sm text-muted">{t("doneWith", { answer: t(`answers.${done}`) })}</p>
          </div>
        ) : null}

        {link?.state === "pending" && !done ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready) void send();
            }}
          >
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("question")}</legend>
              {ANSWERS.map((value) => (
                <label key={value} className="flex min-h-11 items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                  <input type="radio" name="answer" value={value} checked={choice === value} onChange={() => setChoice(value)} />
                  {t(`answers.${value}`)}
                </label>
              ))}
            </fieldset>
            {choice === "different_amount" ? (
              <FormField id="confirm-amount" label={t("amount")}>
                <Input id="confirm-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
              </FormField>
            ) : null}
            {choice ? (
              <FormField id="confirm-note" label={choice === "other" ? t("whatWrong") : t("noteOptional")}>
                <Textarea id="confirm-note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
              </FormField>
            ) : null}
            {needsName ? (
              <>
                <FormField id="confirm-name" label={t("name")}>
                  <Input id="confirm-name" autoComplete="name" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
                </FormField>
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" className="mt-1" checked={ticked} onChange={(event) => setTicked(event.target.checked)} />
                  {t("tick")}
                </label>
              </>
            ) : null}
            {choice ? (
              <div className="space-y-1">
                <Button type="button" variant="secondary" onClick={shareLocation} disabled={locating === "asking" || location !== null}>
                  {location ? t("location.shared") : locating === "asking" ? t("location.asking") : t("location.share")}
                </Button>
                <p className="text-xs text-muted">{locating === "denied" ? t("location.denied") : t("location.why")}</p>
              </div>
            ) : null}
            <p className="text-xs text-muted" data-testid="confirm-notice">
              {t("notice")}
            </p>
            {error ? <p className="text-sm text-danger">{error}</p> : null}
            <Button type="submit" className="w-full" disabled={!ready || pending}>
              {pending ? t("sending") : t("send")}
            </Button>
          </form>
        ) : null}

        <p className="text-xs text-muted">{t("never")}</p>
        {link && token && !reported ? (
          reporting ? (
            <div className="space-y-2">
              <FormField id="confirm-report" label={t("report.why")}>
                <Textarea id="confirm-report" maxLength={500} value={reportReason} onChange={(event) => setReportReason(event.target.value)} />
              </FormField>
              <Button
                type="button"
                variant="secondary"
                disabled={reportReason.trim().length < 3}
                onClick={async () => {
                  const { ok, payload } = await call("report", { token, reason: reportReason.trim() });
                  if (ok) setReported(true);
                  else setError(payload?.error?.message ?? t("failed"));
                }}
              >
                {t("report.send")}
              </Button>
            </div>
          ) : (
            <button type="button" className="text-xs font-medium text-primary underline" onClick={() => setReporting(true)}>
              {t("report.open")}
            </button>
          )
        ) : null}
        {reported ? <p className="text-xs text-muted">{t("report.done")}</p> : null}
      </Card>
    </main>
  );
}

/**
 * The receipt the sender chose to show (ADR-117). Fetched with the token in the body, never put in a URL, and kept
 * only in this page's memory.
 */
function SharedReceipt({ token }: { token: string }) {
  const t = useTranslations("confirm");
  const [file, setFile] = useState<{ url: string; pdf: boolean } | null | "failed">(null);
  useEffect(() => {
    let url: string | null = null;
    void fetch("/api/v1/public/confirmations/receipt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("not shown");
        const blob = await response.blob();
        url = URL.createObjectURL(blob);
        setFile({ url, pdf: blob.type === "application/pdf" });
      })
      .catch(() => setFile("failed"));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [token]);
  if (file === null || file === "failed") return null;
  return (
    <figure className="space-y-1" data-testid="confirm-receipt">
      <figcaption className="text-sm font-medium">{t("receipt")}</figcaption>
      {file.pdf ? (
        <a href={file.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary">
          {t("openReceipt")}
        </a>
      ) : (
        // A blob from this page only, so a plain image.
        <img src={file.url} alt={t("receipt")} className="max-h-96 w-full rounded-card border border-border object-contain" />
      )}
    </figure>
  );
}
