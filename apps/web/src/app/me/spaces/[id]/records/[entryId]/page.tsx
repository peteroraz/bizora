"use client";

import { Badge, Button, buttonVariants, Card, FormField, Input, PageHeader, Select, Skeleton } from "@bizora/ui";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { BookMissing, type Book, useBook } from "../../book-setup";
import { comesIn, type Entry, useRecordText } from "../shared";
import { BOOK_ENTRY_MAX_RECEIPTS } from "@bizora/contracts";
import { useTranslations } from "next-intl";
import { ProofPicker } from "../../../../proof-picker";
import { Confirmation } from "./confirmation";

type Story = { entry: Entry; replaced: Entry | null; settles: Entry | null; repayments: Entry[]; canCorrect: boolean; canMove: boolean; canAddProof: boolean };
type OtherBook = { id: string; name: string; currency: string; role: string };

/** One record and what happened to it (ADR-114): corrected, removed or moved records stay, marked. */
export default function RecordPage() {
  const { id, entryId } = useParams<{ id: string; entryId: string }>();
  const { loaded } = useBook(id);
  const [story, setStory] = useState<Story | null | "missing">(null);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/books/${id}/entries/${entryId}`).catch(() => null);
    setStory(response?.ok ? (await response.json()).data : "missing");
  }, [id, entryId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loaded === null || story === null) return <Skeleton className="h-60 w-full" />;
  if (loaded === "missing" || story === "missing") return <BookMissing />;
  return <Record book={loaded.book} story={story} reload={load} />;
}

function Record({ book, story, reload }: { book: Book; story: Story; reload: () => Promise<void> }) {
  const { t, money, when, day, stateText } = useRecordText(book.currency);
  const { entry } = story;
  const state = stateText(entry);
  const live = entry.state === "live";
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      {/* Long names and references wrap inside the card instead of running out of it. */}
      <dd className="min-w-0 break-words text-right [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
  return (
    <>
      <Link href={`/me/spaces/${book.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {book.name}
      </Link>
      <PageHeader title={`${comesIn(entry.kind) ? "+" : "−"}${money(entry.amountMinor)}`} description={t(`kinds.${entry.kind}`)} />
      {state ? (
        <Card className="space-y-1 border-warning" role="status">
          <p className="text-sm font-medium">
            <Badge>{state}</Badge> {entry.cancelledAt ? t("detail.cancelled", { state, when: when(entry.cancelledAt) }) : null}
          </p>
          {entry.cancelReason ? <p className="text-sm text-muted">{t("detail.reason", { reason: entry.cancelReason })}</p> : null}
          {entry.replacedById ? (
            <Link href={`/me/spaces/${book.id}/records/${entry.replacedById}`} className="text-sm font-medium text-primary">
              {t("detail.seeNew")}
            </Link>
          ) : null}
          {entry.movedTo?.bookName ? (
            <Link href={`/me/spaces/${entry.movedTo.bookId}`} className="text-sm font-medium text-primary">
              {t("detail.seeOther")}
            </Link>
          ) : null}
        </Card>
      ) : null}
      {entry.wasAmountMinor && entry.replacesEntryId ? (
        <p className="text-sm text-muted">
          {t("states.was", { amount: money(entry.wasAmountMinor) })}{" "}
          <Link href={`/me/spaces/${book.id}/records/${entry.replacesEntryId}`} className="font-medium text-primary">
            {t("detail.seeOld")}
          </Link>
        </p>
      ) : null}
      {entry.movedFrom ? <p className="text-sm text-muted">{entry.movedFrom.bookName ? t("states.movedFrom", { book: entry.movedFrom.bookName }) : t("states.movedFromSomewhere")}</p> : null}
      <Card>
        <dl className="divide-y divide-border" data-testid="record-details">
          {row(t("detail.when"), when(entry.occurredAt))}
          {entry.person ? row(t("detail.person"), entry.person.name) : null}
          {entry.category ? row(t("detail.category"), entry.category.name) : null}
          {entry.note ? row(t("detail.note"), entry.note) : null}
          {entry.reference ? row(t("detail.reference"), entry.reference) : null}
          {entry.dueOn ? row(t("detail.due"), day(entry.dueOn)) : null}
          {entry.outstandingMinor !== null ? row(t("detail.left"), entry.outstandingMinor === "0" ? t("states.settled") : money(entry.outstandingMinor)) : null}
          {story.settles ? row(t("detail.pays"), `${t(`kinds.${story.settles.kind}`)}: ${story.settles.person?.name ?? ""} ${money(story.settles.amountMinor)}`) : null}
        </dl>
        <p className="mt-2 text-xs text-muted">{t("detail.addedBy", { name: entry.createdBy ?? "", when: when(entry.createdAt) })}</p>
      </Card>
      {entry.kind === "out" ? (
        <Confirmation book={book} entry={entry} canAsk={book.status === "active" && book.permissions.includes("space.confirmations.manage")} />
      ) : null}
      <Proof book={book} entry={entry} canAdd={story.canAddProof} done={reload} />
      {story.repayments.length > 0 ? (
        <section className="space-y-2" aria-labelledby="record-repayments">
          <h2 id="record-repayments" className="text-lg font-semibold">
            {t("detail.repayments")}
          </h2>
          <Card className="p-0">
            <ul className="divide-y divide-border">
              {story.repayments.map((item) => (
                <li key={item.id}>
                  <Link href={`/me/spaces/${book.id}/records/${item.id}`} className="flex justify-between gap-3 px-4 py-2 text-sm">
                    <span className={item.state === "live" ? "" : "text-muted line-through"}>{when(item.occurredAt)}</span>
                    <span className={item.state === "live" ? "tabular-nums" : "tabular-nums text-muted line-through"}>{money(item.amountMinor)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
      {live && story.canCorrect ? <Actions book={book} entry={entry} canMove={story.canMove} done={reload} /> : null}
      {live && !story.canCorrect && book.status === "active" && book.permissions.includes("book.record") ? <p className="text-sm text-muted">{t("detail.onlyOwner")}</p> : null}
    </>
  );
}

function Actions({ book, entry, canMove, done }: { book: Book; entry: Entry; canMove: boolean; done: () => Promise<void> }) {
  const { t } = useRecordText(book.currency);
  const [open, setOpen] = useState<"remove" | "move" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [books, setBooks] = useState<OtherBook[] | null>(null);
  const cancelId = useRef(crypto.randomUUID());
  const newId = useRef(crypto.randomUUID());

  useEffect(() => {
    if (open !== "move" || books) return;
    void api("/api/v1/books")
      .then(async (response) => {
        const items = response.ok ? ((await response.json()).data.items as OtherBook[]) : [];
        setBooks(items.filter((item) => item.id !== book.id && item.currency === book.currency && (item.role === "owner" || item.role === "editor")));
      })
      .catch(() => setBooks([]));
  }, [open, books, book.id, book.currency]);

  async function post(path: string, body: object) {
    setPending(true);
    setError(null);
    const response = await api(`/api/v1/books/${book.id}/entries/${entry.id}/${path}`, { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setError(payload?.error?.message ?? t("failed"));
      return;
    }
    setOpen(null);
    await done();
  }

  return (
    <section className="space-y-3">
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <Link href={`/me/spaces/${book.id}/records/new?corrects=${entry.id}`} className={`${buttonVariants({ variant: "secondary" })} w-full justify-center sm:w-auto`}>
          {t("detail.correct")}
        </Link>
        <Button variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(open === "remove" ? null : "remove")} aria-expanded={open === "remove"}>
          {t("detail.remove")}
        </Button>
        {canMove ? (
          <Button variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(open === "move" ? null : "move")} aria-expanded={open === "move"}>
            {t("detail.move")}
          </Button>
        ) : null}
      </div>
      {open === "remove" ? (
        <Card className="space-y-3">
          <p className="text-sm">{t("detail.removeBody")}</p>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
              void post("correct", { id: cancelId.current, reason: reason || null });
            }}
          >
            <FormField id="remove-reason" label={t("detail.removeReason")}>
              <Input id="remove-reason" name="reason" maxLength={200} autoComplete="off" />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={pending}>
                {t("detail.removeYes")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
                {t("detail.removeNo")}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
      {open === "move" ? (
        <Card className="space-y-3">
          <p className="text-sm">{t("detail.moveBody")}</p>
          {books === null ? <Skeleton className="h-10 w-full" /> : null}
          {books && books.length === 0 ? <p className="text-sm text-muted">{t("detail.noOtherBooks", { currency: book.currency })}</p> : null}
          {books && books.length > 0 ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const toBookId = String(new FormData(event.currentTarget).get("toBookId") ?? "");
                void post("move", { id: cancelId.current, newId: newId.current, toBookId });
              }}
            >
              <FormField id="move-to" label={t("detail.moveTo")}>
                <Select id="move-to" name="toBookId" defaultValue={books[0]?.id}>
                  {books.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <Button type="submit" disabled={pending}>
                {t("detail.moveYes")}
              </Button>
            </form>
          ) : null}
        </Card>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The record's receipts and proof (ADR-116, ADR-118), each named by who uploaded it and opened from the book's private
 * store. Proof can be added later by the person who added the record, or the book's owner; the money never changes.
 */
function Proof({ book, entry, canAdd, done }: { book: Book; entry: Entry; canAdd: boolean; done: () => Promise<void> }) {
  const t = useTranslations("me.records");
  const proofT = useTranslations("me.proof");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repeat, setRepeat] = useState<{ ids: string[]; message: string } | null>(null);
  if (entry.receipts.length === 0 && !canAdd) return null;

  async function attach(ids: string[], allowRepeatReceipt = false) {
    setError(null);
    const response = await api(`/api/v1/books/${book.id}/entries/${entry.id}/proof`, { method: "POST", body: JSON.stringify({ evidenceIds: ids, allowRepeatReceipt }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok) {
      setRepeat(null);
      setAdding(false);
      await done();
      return;
    }
    if (payload?.error?.code === "RECEIPT_REPEATED") setRepeat({ ids, message: payload.error.message });
    else setError(response ? (payload?.error?.message ?? proofT("failed")) : proofT("needsNetwork"));
  }

  return (
    <section className="space-y-2" aria-labelledby="record-receipts">
      <h2 id="record-receipts" className="text-lg font-semibold">
        {t("detail.receipts")}
      </h2>
      {entry.receipts.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="record-receipts">
            {entry.receipts.map((receipt) => (
              <li key={receipt.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium">{t("detail.receiptBy", { name: receipt.uploadedBy ?? entry.createdBy ?? "" })}</span>
                  {receipt.originalName ? <span className="block truncate text-xs text-muted">{receipt.originalName}</span> : null}
                  {/* A voice note kept as proof plays here (ADR-140). */}
                  {receipt.contentType.startsWith("audio/") ? <audio controls preload="none" src={`/api/v1/spaces/${book.id}/evidence/${receipt.id}`} className="mt-1 h-8 w-full max-w-[16rem]" data-testid="record-voice-note" /> : null}
                </span>
                <a href={`/api/v1/spaces/${book.id}/evidence/${receipt.id}`} target="_blank" rel="noopener noreferrer" className="shrink-0 font-medium text-primary">
                  {receipt.contentType.startsWith("image/") || receipt.contentType === "application/pdf" ? t("detail.viewReceipt") : receipt.contentType.startsWith("audio/") ? t("detail.openVoice") : t("detail.downloadFile")}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <p className="text-sm text-muted">{proofT("none")}</p>
      )}
      {canAdd && entry.receipts.length < BOOK_ENTRY_MAX_RECEIPTS ? (
        adding ? (
          <Card className="space-y-2">
            <p className="text-xs text-muted">{proofT("hint")}</p>
            <ProofPicker bookId={book.id} items={[]} already={entry.receipts.length} onAdd={(proof) => void attach([proof.id])} />
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              {proofT("cancel")}
            </Button>
          </Card>
        ) : (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            {proofT("add")}
          </Button>
        )
      ) : null}
      {repeat ? (
        <div className="space-y-2 rounded-card border border-warning bg-warning-bg p-3" role="alert">
          <p className="text-sm text-warning">{repeat.message}</p>
          <Button size="sm" variant="secondary" onClick={() => void attach(repeat.ids, true)}>
            {proofT("addAnyway")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
