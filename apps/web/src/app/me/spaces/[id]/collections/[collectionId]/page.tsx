"use client";

import { parseAmount } from "@bizora/contracts";
import { Badge, Button, buttonVariants, Card, FormField, Input, SafeForm, Select, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay, formatPhone } from "@/i18n/format";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { useMe } from "../../../../me-context";
import { uploadProof } from "../../../../proof";
import { BookHeader, BookMissing, send, useBook } from "../../book-setup";
import type { CollectionDetail, CollectionDueView } from "../collection-types";

const FILTERS = ["all", "not_paid", "part", "paid"] as const;
type Filter = (typeof FILTERS)[number];

/**
 * One collection (ADR-143): everyone's line in a round, with Paid or Part. Each payment is a Money in record in the
 * book, with optional proof; with no network it waits on the phone and goes when the network is back, once.
 */
function Collection() {
  const { id, collectionId } = useParams<{ id: string; collectionId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const t = useTranslations("me.collections");
  const v = useTranslations("me.collections.view");
  const locale = useFormatLocale();
  const me = useMe();
  const { loaded } = useBook(id);
  const period = search.get("period");
  const [data, setData] = useState<CollectionDetail | null | "missing">(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<{ dueId: string; mode: "part" | "amount" } | null>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/books/${id}/collections/${collectionId}${period ? `?period=${period}` : ""}`).catch(() => null);
    setData(response?.ok ? (await response.json()).data.collection : response && response.status < 500 ? "missing" : null);
  }, [id, collectionId, period]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loaded === null || data === null) return <Skeleton className="h-60 w-full" />;
  if (loaded === "missing" || data === "missing") return <BookMissing />;
  const { book } = loaded;
  const money = (minor: string | bigint) => formatCurrency(BigInt(minor), book.currency, locale);
  const canPay = book.status === "active" && book.permissions.includes("book.record") && !data.closed;
  const canEdit = book.status === "active" && book.permissions.includes("book.collect") && !data.closed;
  const totals = data.period;
  const dues = data.dues.filter((due) => (filter === "all" || due.state === filter) && (!query.trim() || due.name.toLowerCase().includes(query.trim().toLowerCase())));

  async function pay(due: CollectionDueView, amountMinor: bigint, proof: File | null) {
    setBusy(true);
    setMessage(null);
    let evidenceIds: string[] | undefined;
    if (proof) {
      const uploaded = await uploadProof(id, proof, proof.name);
      if (!("proof" in uploaded)) {
        setBusy(false);
        return setMessage({ text: v("failed"), error: true });
      }
      evidenceIds = [uploaded.proof.id];
    }
    const record = {
      id: crypto.randomUUID(),
      kind: "in" as const,
      amountMinor: amountMinor.toString(),
      occurredAt: new Date().toISOString(),
      personId: due.personId,
      categoryId: (data as CollectionDetail).categoryId,
      note: (data as CollectionDetail).name,
      collectionDueId: due.id,
      ...(evidenceIds ? { evidenceIds } : {}),
    };
    const response = await api(`/api/v1/books/${id}/entries`, { method: "POST", body: JSON.stringify(record) }, { waitMs: 10_000 }).catch(() => null);
    const values = { amount: money(amountMinor), name: due.name };
    if (!response || response.status >= 500) {
      const kept = await keep({ id: record.id, userId: me.user.id, spaceId: id, bookName: book.name, currency: book.currency, personName: due.name, payload: record }).catch(() => null);
      setBusy(false);
      setOpen(null);
      return setMessage(kept ? { text: v("kept", values), error: false } : { text: v("failed"), error: true });
    }
    const body = await response.json().catch(() => null);
    setBusy(false);
    if (!response.ok) return setMessage({ text: body?.error?.fieldErrors?.[0]?.message ?? body?.error?.message ?? v("failed"), error: true });
    setOpen(null);
    setMessage({ text: v("saved", values), error: false });
    void load();
  }

  async function setAmount(due: CollectionDueView, raw: string) {
    const amount = raw.trim() ? parseAmount(raw, book.currency) : null;
    if (raw.trim() && (!amount || amount <= 0n)) return setMessage({ text: t("form.badAmount"), error: true });
    const result = await send(`/api/v1/books/${id}/collections/${collectionId}/dues/${due.id}`, "PATCH", { amountMinor: amount === null ? null : amount.toString() });
    if (result.error !== null) return setMessage({ text: result.error || v("failed"), error: true });
    setOpen(null);
    void load();
  }

  async function close() {
    const result = await send(`/api/v1/books/${id}/collections/${collectionId}/close`, "POST", {});
    if (result.error !== null) return setMessage({ text: result.error || v("failed"), error: true });
    setClosing(false);
    void load();
  }

  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${id}/collections`, label: v("back") }} />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold" data-testid="collection-name">
          {data.name}
        </h2>
        <p className="text-sm text-muted">
          {[data.listName, t(`repeat.${data.repeat}`), data.amountMinor ? t("each", { amount: money(data.amountMinor) }) : t("anyAmount")].join(" · ")}
        </p>
      </div>
      {data.closed ? (
        <p className="rounded-card border border-border bg-sidebar px-4 py-3 text-sm" role="status">
          {v("closedNote")}
        </p>
      ) : null}

      {totals ? (
        <Card className="space-y-2" data-testid="collection-totals">
          {data.periods.length > 1 ? (
            <FormField id="collection-round" label={v("round")}>
              <Select id="collection-round" value={totals.id} onChange={(event) => router.replace(`/me/spaces/${id}/collections/${collectionId}?period=${event.target.value}`)}>
                {data.periods.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.endsOn ? v("roundLabel", { start: formatDay(item.startsOn, locale), end: formatDay(item.endsOn, locale) }) : v("roundOnce", { start: formatDay(item.startsOn, locale) })}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          <p className="text-xl font-semibold tabular-nums">
            {totals.expectedMinor ? t("collected", { collected: money(totals.collectedMinor), expected: money(totals.expectedMinor) }) : t("collectedOpen", { collected: money(totals.collectedMinor) })}
          </p>
          <p className="text-sm text-muted">{t("counts", { paid: totals.counts.paid, part: totals.counts.part, notPaid: totals.counts.not_paid })}</p>
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group">
        {FILTERS.map((value) => (
          <Button key={value} size="sm" variant={filter === value ? "primary" : "outline"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {v(`filter.${value}`)}
          </Button>
        ))}
      </div>
      <Input aria-label={v("search")} placeholder={v("search")} value={query} onChange={(event) => setQuery(event.target.value)} />
      {message ? (
        <p className={message.error ? "text-sm text-danger" : "text-sm text-success"} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}

      {data.dues.length === 0 ? (
        <Card className="space-y-2">
          <p className="text-sm text-muted">{v("empty")}</p>
          <Link href={`/me/spaces/${id}/collections/lists/${data.listId}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {v("editList")}
          </Link>
        </Card>
      ) : dues.length === 0 ? (
        <p className="text-sm text-muted">{v("nobody")}</p>
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="collection-dues">
            {dues.map((due) => {
              const left = due.leftMinor === null ? null : BigInt(due.leftMinor);
              const full = left !== null && left > 0n;
              return (
                <li key={due.id} className="space-y-2 px-4 py-3" data-testid="collection-due">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">{due.name}</p>
                      {due.phone ? <p className="text-xs text-muted">{formatPhone(due.phone)}</p> : null}
                      <p className="text-sm text-muted">
                        {due.expectedMinor
                          ? due.paidMinor === "0"
                            ? v("owes", { amount: money(due.expectedMinor) })
                            : v("paidOf", { paid: money(due.paidMinor), expected: money(due.expectedMinor) })
                          : due.paidMinor !== "0"
                            ? v("paidAny", { paid: money(due.paidMinor) })
                            : t("anyAmount")}
                        {due.state === "part" && due.leftMinor ? ` · ${v("left", { amount: money(due.leftMinor) })}` : ""}
                      </p>
                    </div>
                    <Badge tone={due.state === "paid" ? "success" : due.state === "part" ? "warning" : "neutral"}>{v(`states.${due.state}`)}</Badge>
                  </div>
                  {due.payments.length ? (
                    <p className="text-xs text-muted">
                      {v("payments")}:{" "}
                      {due.payments.map((payment, index) => (
                        <span key={payment.entryId}>
                          {index ? ", " : ""}
                          <Link href={`/me/spaces/${id}/records/${payment.entryId}`} className="text-primary underline-offset-2 hover:underline">
                            {money(payment.amountMinor)} · {formatDay(payment.occurredAt.slice(0, 10), locale)}
                          </Link>
                          {payment.hasProof ? ` (${v("withProof")})` : ""}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  {canPay && due.state !== "paid" ? (
                    <div className="flex flex-wrap gap-2">
                      {full ? (
                        <Button size="sm" disabled={busy} onClick={() => void pay(due, left!, null)} data-testid="mark-paid">
                          {v("markPaidAmount", { amount: money(left!) })}
                        </Button>
                      ) : null}
                      <Button size="sm" variant={full ? "outline" : "primary"} disabled={busy} onClick={() => setOpen({ dueId: due.id, mode: "part" })}>
                        {full ? v("part") : v("markPaid")}
                      </Button>
                      {canEdit && due.paidMinor === "0" ? (
                        <Button size="sm" variant="ghost" onClick={() => setOpen({ dueId: due.id, mode: "amount" })}>
                          {v("changeAmount")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {open?.dueId === due.id && open.mode === "part" ? <PartForm book={book.currency} busy={busy} onCancel={() => setOpen(null)} onSave={(amount, proof) => void pay(due, amount, proof)} max={left} /> : null}
                  {open?.dueId === due.id && open.mode === "amount" ? (
                    <SafeForm
                      className="flex flex-wrap items-end gap-2"
                      pending={false}
                      onSubmit={(event) => void setAmount(due, String(new FormData(event.currentTarget).get("amount") ?? ""))}
                    >
                      <FormField id={`amount-${due.id}`} label={v("changeAmountLabel", { name: due.name, currency: book.currency })} hint={v("changeAmountHint")}>
                        <Input id={`amount-${due.id}`} name="amount" inputMode="decimal" defaultValue="" autoComplete="off" />
                      </FormField>
                      <SubmitButton pending={false} pendingLabel={v("saveAmount")}>{v("saveAmount")}</SubmitButton>
                      <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
                        {v("cancel")}
                      </Button>
                    </SafeForm>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {canPay ? <p className="text-xs text-muted">{v("undoHint")}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Link href={`/me/spaces/${id}/collections/lists/${data.listId}`} className="text-sm font-medium text-primary">
          {v("editList")}
        </Link>
      </div>
      {canEdit ? (
        closing ? (
          <Card className="space-y-3">
            <p className="text-sm">{v("closeConfirm")}</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void close()}>
                {v("closeYes")}
              </Button>
              <Button variant="ghost" onClick={() => setClosing(false)}>
                {v("cancel")}
              </Button>
            </div>
          </Card>
        ) : (
          <Button variant="ghost" onClick={() => setClosing(true)}>
            {v("close")}
          </Button>
        )
      ) : null}
    </>
  );
}

/** The amount paid now, for a part payment or an open amount, with optional proof. */
function PartForm({ book: currency, busy, max, onCancel, onSave }: { book: string; busy: boolean; max: bigint | null; onCancel: () => void; onSave: (amount: bigint, proof: File | null) => void }) {
  const v = useTranslations("me.collections.view");
  const locale = useFormatLocale();
  const [proof, setProof] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <SafeForm
      className="space-y-3 rounded-card border border-border p-3"
      pending={busy}
      onSubmit={(event) => {
        const amount = parseAmount(String(new FormData(event.currentTarget).get("amount") ?? ""), currency);
        if (!amount || amount <= 0n) return setError(v("failed"));
        if (max !== null && amount > max) return setError(v("tooMuch", { amount: formatCurrency(max, currency, locale) }));
        onSave(amount, proof);
      }}
    >
      <FormField id="part-amount" label={v("partAmount", { currency })}>
        <Input id="part-amount" name="amount" inputMode="decimal" autoComplete="off" required autoFocus />
      </FormField>
      <FormField id="part-proof" label={v("proof")} hint={v("proofHint")}>
        <Input id="part-proof" type="file" accept="image/*,application/pdf" onChange={(event) => setProof(event.target.files?.[0] ?? null)} />
      </FormField>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <SubmitButton pending={busy} pendingLabel={v("record")}>{v("record")}</SubmitButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {v("cancel")}
        </Button>
      </div>
    </SafeForm>
  );
}

export default function CollectionPage() {
  return (
    <Suspense>
      <Collection />
    </Suspense>
  );
}
