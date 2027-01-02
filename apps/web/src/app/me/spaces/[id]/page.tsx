"use client";

import { Badge, Button, buttonVariants, Card, Input, Select, Skeleton } from "@bizora/ui";
import { ArrowDownLeft, ArrowUpRight, BarChart3, ListChecks, Mic, Settings2, Upload } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, FRESH_HEADERS } from "../../../../lib/api";
import { BookHeader, BookMissing, type Book, type Totals, useBook } from "./book-setup";
import { removeRefused, type WaitingRecord } from "../../../../lib/offline/books-outbox";
import { useMe } from "../../me-context";
import { KeptReceipts } from "../../kept-receipts";
import { useKeptReceipts, useWaiting } from "../../waiting";
import { comesIn, type Entry, type EntryKind, useRecordText } from "./records/shared";

const KINDS = ["in", "out", "lend", "borrow", "repay_in", "repay_out"] as const;

/** One book (ADR-114): its totals, buttons to add money, and its records. Setting it up is one tap away. */
export default function BookPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const { loaded, load } = useBook(id);
  const waiting = useWaiting(me.user.id, id);
  const receipts = useKeptReceipts(me.user.id, id);
  // When a waiting record reaches the book, the totals and records are read again.
  const [version, setVersion] = useState(0);
  const sentCount = useRef<number | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const pending = waiting.filter((item) => item.status === "pending").length;
    if (sentCount.current !== null && pending < sentCount.current) {
      void load(true);
      setVersion((value) => value + 1);
    }
    sentCount.current = pending;
  }, [waiting, load]);
  // When a kept receipt reaches the book (ADR-128), the network is back: the book is read again, fresh.
  const uploadedCount = useRef<number | null>(null);
  useEffect(() => {
    if (!receipts) return;
    const uploaded = receipts.filter((item) => item.status !== "waiting").length;
    if (uploadedCount.current !== null && uploaded > uploadedCount.current) void load(true);
    uploadedCount.current = uploaded;
  }, [receipts, load]);
  if (loaded === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") return <BookMissing />;
  const { book, totals } = loaded;
  return (
    <>
      <BookHeader book={book} />
      {book.description ? <p className="text-sm">{book.description}</p> : null}
      <TotalsCard book={book} totals={totals} />
      <AddButtons book={book} totals={totals} />
      {receipts && receipts.length > 0 ? <KeptReceipts items={receipts} /> : null}
      {waiting && waiting.length > 0 ? <Waiting book={book} items={waiting} /> : null}
      <WaitingLinks book={book} version={version} />
      <Records book={book} version={version} />
      <SetupLink book={book} />
    </>
  );
}

function TotalsCard({ book, totals }: { book: Book; totals: Totals }) {
  const { t, money } = useRecordText(book.currency);
  const meaning = useTranslations("me.totals");
  const owes = totals.owedToYou !== "0" || totals.youOwe !== "0" || book.totalMeaning === "owed";
  // One row per total, label left and amount right: long amounts never run into each other on a small phone.
  const row = (label: string, value: string, testId: string, strong = false) => (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className={strong ? "text-sm font-medium" : "text-sm text-muted"}>{label}</dt>
      <dd className={`text-right tabular-nums ${strong ? "text-lg font-semibold" : "font-semibold"}`} data-testid={testId}>
        {money(value)}
      </dd>
    </div>
  );
  return (
    <Card className="space-y-2">
      <dl className="divide-y divide-border sm:grid sm:grid-cols-3 sm:gap-6 sm:divide-y-0">
        {row(t("totals.moneyIn"), totals.moneyIn, "total-in")}
        {row(t("totals.moneyOut"), totals.moneyOut, "total-out")}
        {row(book.totalMeaning === "holding" ? t("totals.holding") : t("totals.difference"), totals.difference, "total-difference", true)}
      </dl>
      {owes ? (
        <dl className="divide-y divide-border border-t border-border sm:grid sm:grid-cols-3 sm:gap-6 sm:divide-y-0">
          {row(t("totals.owedToYou"), totals.owedToYou, "total-owed-to-you")}
          {row(t("totals.youOwe"), totals.youOwe, "total-you-owe")}
        </dl>
      ) : null}
      {/* A book is never a bank account: the screen always says what its total means (document 1, section 1.3). */}
      <p className="text-xs text-muted" data-testid="total-meaning">
        {meaning(book.totalMeaning)}
      </p>
    </Card>
  );
}

function AddButtons({ book, totals }: { book: Book; totals: Totals }) {
  const { t } = useRecordText(book.currency);
  if (book.status !== "active" || !book.permissions.includes("book.record")) return null;
  const href = (kind: string) => `/me/spaces/${book.id}/records/new?kind=${kind}`;
  const owing = totals.owedToYou !== "0" || totals.youOwe !== "0";
  // An even grid: two across on a phone, four on a wide screen, every button the same width.
  const button = (variant: "primary" | "secondary") => `${buttonVariants(variant === "primary" ? {} : { variant: "secondary" })} w-full justify-center`;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="add-buttons">
      <Link href={href("in")} className={button("primary")}>
        <ArrowDownLeft className="h-4 w-4" aria-hidden="true" /> {t("add.in")}
      </Link>
      <Link href={href("out")} className={button("primary")}>
        <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> {t("add.out")}
      </Link>
      <Link href={`/me/spaces/${book.id}/records/new?from=receipt`} className={button("secondary")}>
        <Upload className="h-4 w-4" aria-hidden="true" /> {t("add.receipt")}
      </Link>
      <Link href={`/me/spaces/${book.id}/records/new?from=voice`} className={button("secondary")}>
        <Mic className="h-4 w-4" aria-hidden="true" /> {t("add.voice")}
      </Link>
      <Link href={href("lend")} className={button("secondary")}>
        {t("add.lend")}
      </Link>
      <Link href={href("borrow")} className={button("secondary")}>
        {t("add.borrow")}
      </Link>
      {owing ? (
        <Link href={href("repay")} className={button("secondary")}>
          {t("add.repay")}
        </Link>
      ) : null}
    </div>
  );
}

/** Records kept on this phone with no network (ADR-115): waiting to send, or refused by the book with the reason. */
function Waiting({ book, items }: { book: Book; items: WaitingRecord[] }) {
  const { t, money, when } = useRecordText(book.currency);
  const offline = useTranslations("me.offline");
  const me = useMe();
  const [confirming, setConfirming] = useState<string | null>(null);
  const pending = items.filter((item) => item.status === "pending").length;
  return (
    <section className="space-y-2" aria-labelledby="book-waiting">
      <h2 id="book-waiting" className="text-lg font-semibold">
        {offline("waitingTitle")}
      </h2>
      {pending > 0 ? <p className="text-sm text-muted">{offline("waitingNote", { count: pending })}</p> : null}
      <Card className="p-0">
        <ul className="divide-y divide-border" data-testid="book-waiting">
          {items.map((item) => {
            const kind = item.payload.kind as EntryKind;
            return (
              <li key={item.id} className="space-y-2 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block truncate text-sm font-medium">
                      {item.personName ?? t(`kinds.${kind}`)}
                      {typeof item.payload.note === "string" && item.payload.note ? <span className="font-normal text-muted"> · {item.payload.note}</span> : null}
                    </span>
                    <span className="block text-xs text-muted">
                      {t(`kinds.${kind}`)} · {when(String(item.payload.occurredAt))}
                    </span>
                    {item.status === "pending" ? (
                      <Badge>{item.error ? offline("stillWaiting", { reason: item.error.message }) : offline("waiting")}</Badge>
                    ) : (
                      <span className="block text-sm text-danger" role="alert">
                        {item.error?.message ? offline("refused", { reason: item.error.message }) : offline("refusedNoReason")}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {comesIn(kind) ? "+" : "−"}
                    {money(item.payload.amountMinor)}
                  </span>
                </div>
                {item.status === "rejected" ? (
                  confirming === item.id ? (
                    <div className="space-y-2" role="group" aria-label={offline("remove")}>
                      <p className="text-sm">{offline("removeConfirm")}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="danger" onClick={() => void removeRefused(me.user.id, item.id).then(() => setConfirming(null))}>
                          {offline("removeYes")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                          {offline("removeNo")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setConfirming(item.id)}>
                      {offline("remove")}
                    </Button>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      </Card>
      {pending > 0 ? <p className="text-xs text-muted">{offline("notInTotals")}</p> : null}
    </section>
  );
}

/** Confirmation links still waiting for an answer in this book (ADR-117). Shown only when there are some. */
function WaitingLinks({ book, version }: { book: Book; version: number }) {
  const t = useTranslations("me.confirm");
  const { money, day } = useRecordText(book.currency);
  const [items, setItems] = useState<{ id: string; entityId: string; expiresAt: string; snapshot: { recipientLabel: string; amountMinor: string } }[]>([]);
  useEffect(() => {
    if (!book.permissions.includes("space.confirmations.read")) return;
    void api(`/api/v1/books/${book.id}/confirmations?waiting=1`)
      .then(async (response) => setItems(response.ok ? (await response.json()).data.items : []))
      .catch(() => setItems([]));
  }, [book.id, book.permissions, version]);
  if (items.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="book-links">
      <h2 id="book-links" className="text-lg font-semibold">
        {t("waitingTitle")}
      </h2>
      <Card className="p-0">
        <ul className="divide-y divide-border" data-testid="book-links">
          {items.map((item) => (
            <li key={item.id}>
              <Link href={`/me/spaces/${book.id}/records/${item.entityId}`} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-sidebar">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.snapshot.recipientLabel}</span>
                  <span className="block text-xs text-muted">{t("endsOn", { day: day(item.expiresAt) })}</span>
                </span>
                <span className="shrink-0 tabular-nums">{money(item.snapshot.amountMinor)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function Records({ book, version }: { book: Book; version: number }) {
  const { t, money, when, stateText } = useRecordText(book.currency);
  const [items, setItems] = useState<Entry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [filters, setFilters] = useState<{ q: string; kind: string }>({ q: "", kind: "" });
  const [failed, setFailed] = useState(false);

  const fetchPage = useCallback(
    async (after: string | null) => {
      const query = new URLSearchParams();
      if (filters.q) query.set("q", filters.q);
      if (filters.kind) query.set("kind", filters.kind);
      if (after) query.set("cursor", after);
      const response = await api(`/api/v1/books/${book.id}/entries?${query.toString()}`, version > 0 ? { headers: FRESH_HEADERS } : {}).catch(() => null);
      if (!response?.ok) {
        setFailed(true);
        return;
      }
      const data = (await response.json()).data as { items: Entry[]; nextCursor: string | null };
      setFailed(false);
      setItems((current) => (after && current ? [...current, ...data.items] : data.items));
      setCursor(data.nextCursor);
    },
    // `version` changes when records kept on the phone reach the book.
    [book.id, filters, version],
  );

  useEffect(() => {
    setItems(null);
    void fetchPage(null);
  }, [fetchPage]);

  const filtering = Boolean(filters.q || filters.kind);
  return (
    <section className="space-y-3" aria-labelledby="book-records">
      <h2 id="book-records" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <form
        className="flex flex-wrap gap-2"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setFilters({ q: String(form.get("q") ?? "").trim(), kind: String(form.get("kind") ?? "") });
        }}
      >
        <Input name="q" aria-label={t("list.search")} placeholder={t("list.searchPlaceholder")} className="min-w-40 flex-1" maxLength={80} />
        <Select name="kind" aria-label={t("list.kind")} defaultValue="" className="w-auto">
          <option value="">{t("list.allKinds")}</option>
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kinds.${kind}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          {t("list.find")}
        </Button>
      </form>
      {failed ? (
        <p className="text-sm text-danger" role="alert">
          {t("failed")}
        </p>
      ) : null}
      {items === null && !failed ? <Skeleton className="h-24 w-full" /> : null}
      {items && items.length === 0 ? <p className="text-sm text-muted">{filtering ? t("list.noMatch") : t("list.empty")}</p> : null}
      {items && items.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="book-records">
            {items.map((entry) => {
              const gone = entry.state !== "live";
              const state = stateText(entry);
              return (
                <li key={entry.id}>
                  <Link href={`/me/spaces/${book.id}/records/${entry.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-sidebar">
                    <span className="min-w-0 space-y-0.5">
                      <span className={gone ? "block truncate text-sm text-muted line-through" : "block truncate text-sm font-medium"}>
                        {entry.person?.name ?? entry.category?.name ?? t(`kinds.${entry.kind}`)}
                        {entry.note ? <span className="font-normal text-muted"> · {entry.note}</span> : null}
                      </span>
                      <span className="block text-xs text-muted">
                        {t(`kinds.${entry.kind}`)}
                        {entry.category && entry.person ? ` · ${entry.category.name}` : ""} · {when(entry.occurredAt)}
                      </span>
                      {state ? <Badge>{state}</Badge> : null}
                      {entry.wasAmountMinor ? <span className="block text-xs text-muted">{t("states.was", { amount: money(entry.wasAmountMinor) })}</span> : null}
                      {entry.outstandingMinor && entry.outstandingMinor !== "0" ? <span className="block text-xs text-warning">{t("states.left", { amount: money(entry.outstandingMinor) })}</span> : null}
                    </span>
                    <span className={`shrink-0 text-sm font-semibold tabular-nums ${gone ? "text-muted line-through" : comesIn(entry.kind) ? "text-success" : ""}`}>
                      {comesIn(entry.kind) ? "+" : "−"}
                      {money(entry.amountMinor)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      {cursor ? (
        <Button variant="secondary" onClick={() => void fetchPage(cursor)}>
          {t("list.more")}
        </Button>
      ) : null}
    </section>
  );
}

function SetupLink({ book }: { book: Book }) {
  const { t } = useRecordText(book.currency);
  const reports = useTranslations("me.reports");
  const collections = useTranslations("me.collections");
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-3">
      <Link href={`/me/spaces/${book.id}/collections`} className="inline-flex items-center gap-2 text-sm font-medium text-primary" data-testid="book-collections-link">
        <ListChecks className="h-4 w-4" aria-hidden="true" /> {collections("link")}
      </Link>
      <Link href={`/me/spaces/${book.id}/reports`} className="inline-flex items-center gap-2 text-sm font-medium text-primary" data-testid="book-reports-link">
        <BarChart3 className="h-4 w-4" aria-hidden="true" /> {reports("link")}
      </Link>
      <Link href={`/me/spaces/${book.id}/settings`} className="inline-flex items-center gap-2 text-sm font-medium text-primary">
        <Settings2 className="h-4 w-4" aria-hidden="true" /> {t("setup")}
      </Link>
    </div>
  );
}
