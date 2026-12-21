"use client";

import { BOOK_CURRENCY_COUNTRY, normalizePhoneToE164, whatsAppHref } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, FormField, Input, Select, Skeleton } from "@bizora/ui";
import { Copy, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../../../../../lib/api";
import type { Book } from "../../book-setup";
import { type Entry, useRecordText } from "../shared";

export type LinkView = {
  id: string;
  state: "pending" | "answered" | "revoked" | "frozen" | "expired";
  snapshot: { recipientLabel: string; amountMinor: string; currency: string; occurredOn: string; referenceLast4: string | null; senderName: string; bank: string | null };
  expiresAt: string;
  createdAt: string;
  answer: { answer: "received" | "not_received" | "different_amount" | "other"; amountMinor: string | null; note: string | null; typedName: string | null; evidenceLevel: string; answeredAt: string } | null;
};

const DAYS = [1, 3, 7, 14, 30];

/** What the recipient said, in the sender's words. Never "verified": the recipient acknowledged it (ADR-111). */
export function useAnswerText(currency: string) {
  const t = useTranslations("me.confirm");
  const { money } = useRecordText(currency);
  return (answer: NonNullable<LinkView["answer"]>) =>
    answer.answer === "different_amount" && answer.amountMinor ? t("answers.different_amount", { amount: money(answer.amountMinor) }) : t(`answers.${answer.answer}`);
}

/**
 * Request confirmation on a Money Out record (ADR-117): make a link, send it on WhatsApp, and see the answer here.
 * The link's secret part is shown once; Bukzora keeps only its fingerprint.
 */
export function Confirmation({ book, entry, canAsk }: { book: Book; entry: Entry; canAsk: boolean }) {
  const t = useTranslations("me.confirm");
  const { money, when, day } = useRecordText(book.currency);
  const answerText = useAnswerText(book.currency);
  const [links, setLinks] = useState<LinkView[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [made, setMade] = useState<{ url: string; phone: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/spaces/${book.id}/confirmations?entityType=book_entry&entityId=${entry.id}`).catch(() => null);
    setLinks(response?.ok ? (await response.json()).data.items : []);
  }, [book.id, entry.id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function make(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    setPending(true);
    setError(null);
    const response = await api(`/api/v1/books/${book.id}/entries/${entry.id}/confirmations`, {
      method: "POST",
      body: JSON.stringify({ recipientLabel: name, expiresInDays: Number(form.get("days") ?? 7), showReceipt: form.get("showReceipt") === "on" }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setError(response ? (payload?.error?.message ?? t("failed")) : t("needsNetwork"));
      return;
    }
    // The secret is after #, so it never reaches a server log (ADR-111).
    setMade({ url: `${window.location.origin}/c#${payload.data.token}`, phone: String(form.get("phone") ?? "").trim(), name });
    setAsking(false);
    await load();
  }

  async function cancel(linkId: string) {
    await api(`/api/v1/spaces/${book.id}/confirmations/${linkId}/revoke`, { method: "POST" }).catch(() => null);
    await load();
  }

  const whatsApp = (link: { url: string; phone: string; name: string }) => {
    const text = t("message", { name: link.name, amount: money(entry.amountMinor), day: day(entry.occurredAt) }) + ` ${link.url}`;
    const country = BOOK_CURRENCY_COUNTRY[book.currency as keyof typeof BOOK_CURRENCY_COUNTRY];
    const phone = link.phone ? (link.phone.startsWith("+") ? link.phone : country ? normalizePhoneToE164(link.phone, country) : null) : null;
    return phone ? whatsAppHref(phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const waiting = links?.some((link) => link.state === "pending");
  return (
    <section className="space-y-3" aria-labelledby="record-confirmation">
      <h2 id="record-confirmation" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {links === null ? <Skeleton className="h-16 w-full" /> : null}
      {links && links.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="record-links">
            {links.map((link) => (
              <li key={link.id} className="space-y-1 px-4 py-3 text-sm">
                {link.state === "answered" && link.answer ? (
                  <>
                    <p className="font-medium">
                      {t("acknowledged")} <Badge>{answerText(link.answer)}</Badge>
                    </p>
                    <p className="text-muted">
                      {t("answeredBy", { name: link.answer.typedName ?? link.snapshot.recipientLabel, when: when(link.answer.answeredAt) })} · {t(`levels.${link.answer.evidenceLevel}`)}
                    </p>
                    {link.answer.note ? <p className="text-muted">{t("theirNote", { note: link.answer.note })}</p> : null}
                    <Link href={`/me/spaces/${book.id}/records/${entry.id}/acknowledgement?link=${link.id}`} className="font-medium text-primary">
                      {t("download")}
                    </Link>
                  </>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      {link.state === "pending"
                        ? t("waitingFor", { name: link.snapshot.recipientLabel, day: day(link.expiresAt) })
                        : t(`states.${link.state}`, { name: link.snapshot.recipientLabel })}
                    </span>
                    {link.state === "pending" && canAsk ? (
                      <Button size="sm" variant="ghost" className="shrink-0" onClick={() => void cancel(link.id)}>
                        {t("cancel")}
                      </Button>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {made ? (
        <Card className="space-y-3" data-testid="new-link">
          <p className="text-sm font-medium">{t("ready", { name: made.name })}</p>
          <div className="flex flex-wrap gap-2">
            <a href={whatsApp(made)} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("whatsApp")}
            </a>
            <Button
              variant="secondary"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(made.url)
                  .then(() => setCopied(true))
                  .catch(() => undefined)
              }
            >
              <Copy className="h-4 w-4" aria-hidden="true" /> {copied ? t("copied") : t("copy")}
            </Button>
          </div>
          <Input readOnly value={made.url} aria-label={t("linkLabel")} onFocus={(event) => event.currentTarget.select()} />
          <p className="text-xs text-muted">{t("onlyOnce")}</p>
        </Card>
      ) : null}

      {canAsk && entry.kind === "out" && entry.state === "live" && !asking ? (
        <div className="space-y-1">
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {waiting ? t("askAgain") : t("ask")}
          </Button>
          <p className="text-xs text-muted">{t("askHelp")}</p>
        </div>
      ) : null}

      {asking ? (
        <Card>
          <form className="space-y-3" onSubmit={(event) => void make(event)}>
            <FormField id="link-name" label={t("name")}>
              <Input id="link-name" name="name" defaultValue={entry.person?.name ?? ""} minLength={2} maxLength={120} required autoComplete="off" />
            </FormField>
            <FormField id="link-phone" label={t("phone")} hint={t("phoneHint")}>
              <Input id="link-phone" name="phone" inputMode="tel" maxLength={32} autoComplete="off" />
            </FormField>
            <FormField id="link-days" label={t("days")}>
              <Select id="link-days" name="days" defaultValue="7">
                {DAYS.map((days) => (
                  <option key={days} value={days}>
                    {t("daysOption", { days })}
                  </option>
                ))}
              </Select>
            </FormField>
            {entry.receipts.length > 0 ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="showReceipt" className="mt-1" />
                <span>{t("showReceipt")}</span>
              </label>
            ) : null}
            <p className="text-xs text-muted">{t("whatTheySee")}</p>
            {waiting ? <p className="text-xs text-warning">{t("replaces")}</p> : null}
            {error ? (
              <p className="text-sm text-danger" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={pending}>
                {pending ? t("making") : t("make")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                {t("never")}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
    </section>
  );
}
