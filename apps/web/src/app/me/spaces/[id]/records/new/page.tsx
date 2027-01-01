"use client";

import { parseAmount, amountText } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Select, Skeleton, SubmitButton, Textarea } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { keptReceipt, removeReceipt } from "../../../../../../lib/offline/books-receipts";
import { useMe } from "../../../../me-context";
import { type Book, BookMissing, type Category, type Person, useBook } from "../../book-setup";
import { type Entry, type EntryKind, nowLocal, toLocal, useRecordText } from "../shared";
import type { UploadedProof } from "../../../../proof";
import { ProofPicker } from "../../../../proof-picker";
import { FileRecords } from "./file-records";
import { type CheckField, type FileFound, type Mode, type Prefill, prefillFromKept, ReceiptStep, VoiceStep } from "./prefill";

const MODES: Mode[] = ["in", "out", "lend", "borrow", "repay"];
const modeOf = (kind: EntryKind): Mode => (kind === "repay_in" || kind === "repay_out" ? "repay" : kind);

/**
 * Add a record, or correct one (ADR-114). Each form gets its own id once, so sending it twice, or again after a
 * dropped connection, saves it once. A correction never changes the old record: the API cancels it and adds this one.
 */
function RecordForm() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const corrects = search.get("corrects");
  const { loaded } = useBook(id);
  const [old, setOld] = useState<Entry | null | "missing">(corrects ? null : "missing");
  const from = corrects ? null : search.get("from");
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  // A voice note or a document that listed several records (ADR-140).
  const [found, setFound] = useState<FileFound | null>(null);
  const prefillT = useTranslations("me.prefill");
  const keptT = useTranslations("me.keptReceipts");
  const me = useMe();
  // A receipt kept on this phone with no network, now uploaded (and read, when it could be): ADR-128.
  const keptId = from === "kept" ? search.get("receipt") : null;
  const [keptGone, setKeptGone] = useState(false);
  const book = loaded && loaded !== "missing" ? loaded.book : null;
  useEffect(() => {
    if (!keptId || !book) return;
    void keptReceipt(me.user.id, keptId)
      .then((item) => {
        if (!item || item.spaceId !== book.id || !item.evidenceId) setKeptGone(true);
        else setPrefill(prefillFromKept(item, book.currency, prefillT));
      })
      .catch(() => setKeptGone(true));
    // prefillT is stable; the book is read once it has loaded.
  }, [keptId, book?.id, me.user.id]);

  useEffect(() => {
    if (!corrects) return;
    void api(`/api/v1/books/${id}/entries/${corrects}`)
      .then(async (response) => setOld(response.ok ? (await response.json()).data.entry : "missing"))
      .catch(() => setOld("missing"));
  }, [corrects, id]);

  const requested = search.get("kind") as Mode | null;
  const mode: Mode = corrects && old && old !== "missing" ? modeOf(old.kind) : prefill ? prefill.mode : requested && MODES.includes(requested) ? requested : "out";

  if (loaded === null || (corrects && old === null)) return <Skeleton className="h-60 w-full" />;
  if (loaded === "missing" || (corrects && old === "missing")) return <BookMissing />;
  const correcting = corrects && old && old !== "missing" ? old : null;
  if (keptId && !prefill) {
    return keptGone ? (
      <Card className="space-y-3">
        <p className="text-sm">{keptT("gone")}</p>
        <Link href={`/me/spaces/${loaded.book.id}`} className={buttonVariants({ variant: "secondary" })}>
          {keptT("back")}
        </Link>
      </Card>
    ) : (
      <Skeleton className="h-60 w-full" />
    );
  }
  if (found && !prefill) return <FileRecords book={loaded.book} categories={loaded.categories} found={found} />;
  // Upload Receipt and Speak a record fill the same form, to be checked before saving (ADR-116).
  if ((from === "receipt" || from === "voice") && !prefill) {
    return (
      <>
        <PageHeader title={from === "receipt" ? prefillT("receiptTitle") : prefillT("voiceTitle")} description={loaded.book.name} />
        {from === "receipt" ? <ReceiptStep book={loaded.book} onReady={setPrefill} onMany={setFound} /> : <VoiceStep book={loaded.book} onReady={setPrefill} />}
        <Link href={`/me/spaces/${loaded.book.id}/records/new?kind=out`} className="text-sm font-medium text-primary">
          {prefillT("typeInstead")}
        </Link>
      </>
    );
  }
  return (
    <Form
      key={prefill?.readingId ?? prefill?.evidenceIds[0] ?? "typed"}
      book={loaded.book}
      categories={loaded.categories}
      people={loaded.people}
      initialMode={mode}
      correcting={correcting}
      prefill={prefill}
      keptId={keptId && prefill ? keptId : null}
    />
  );
}

function Form({
  book,
  categories,
  people,
  initialMode,
  correcting,
  prefill,
  keptId,
}: {
  book: Book;
  categories: Category[];
  people: Person[];
  initialMode: Mode;
  correcting: Entry | null;
  prefill: Prefill | null;
  /** The kept receipt this record is from; it leaves the phone once the record is saved (ADR-128). */
  keptId: string | null;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [owed, setOwed] = useState<Entry[] | null>(null);
  useEffect(() => {
    if (mode !== "repay") return;
    void api(`/api/v1/books/${book.id}/owed`)
      .then(async (response) => setOwed(response.ok ? (await response.json()).data.items : []))
      .catch(() => setOwed([]));
  }, [book.id, mode]);
  const prefillT = useTranslations("me.prefill");
  const proofT = useTranslations("me.proof");
  const check = (field: CheckField) => (prefill?.check.includes(field) ? prefillT("check") : undefined);
  // Proof already on the record (a correction) or from the receipt it was read from, plus any attached here (ADR-118).
  const kept = correcting ? correcting.receipts.map((receipt) => receipt.id) : (prefill?.evidenceIds ?? []);
  const [added, setAdded] = useState<UploadedProof[]>([]);
  const evidenceIds = [...kept, ...added.map((proof) => proof.id).filter((id) => !kept.includes(id))];
  const [repeat, setRepeat] = useState<string | null>(null);
  const allowRepeat = useRef(false);
  const router = useRouter();
  const me = useMe();
  const { t, money } = useRecordText(book.currency);
  const offline = useTranslations("me.offline");
  const newId = useRef(crypto.randomUUID());
  const cancelId = useRef(crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = correcting ? `/me/spaces/${book.id}/records/${correcting.id}` : `/me/spaces/${book.id}`;

  // When correcting money paid back, the lending it settles is offered too, with this record's own amount added back.
  const settleChoices = (owed ?? []).map((item) =>
    item.id === correcting?.settlesEntryId ? { ...item, outstandingMinor: (BigInt(item.outstandingMinor ?? "0") + BigInt(correcting.amountMinor)).toString() } : item,
  );
  if (correcting?.settlesEntryId && !settleChoices.some((item) => item.id === correcting.settlesEntryId)) {
    settleChoices.push({ ...correcting, id: correcting.settlesEntryId, kind: correcting.kind === "repay_in" ? "lend" : "borrow", outstandingMinor: correcting.amountMinor });
  }
  const loanKind = mode === "lend" || mode === "borrow";
  const direction = mode === "in" || mode === "borrow" ? "in" : "out";
  const usableCategories = categories.filter((category) => !category.archived && (category.direction === "both" || category.direction === direction));

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const amount = parseAmount(text("amount"), book.currency);
    if (amount === null || amount <= 0n) {
      setError(t("amountInvalid"));
      return;
    }
    let kind: EntryKind = mode === "repay" ? "repay_in" : mode;
    const settlesEntryId = mode === "repay" ? text("settles") : null;
    if (mode === "repay") {
      const owedItem = settleChoices.find((item) => item.id === settlesEntryId);
      kind = owedItem?.kind === "borrow" ? "repay_out" : "repay_in";
    }
    const record = {
      id: newId.current,
      kind,
      amountMinor: amount.toString(),
      occurredAt: new Date(text("when")).toISOString(),
      personName: mode === "repay" ? null : text("person") || null,
      categoryId: text("category") || null,
      note: text("note") || null,
      reference: text("reference") || null,
      dueOn: loanKind ? text("dueOn") || null : null,
      settlesEntryId,
      ...(evidenceIds.length ? { evidenceIds } : {}),
      ...(allowRepeat.current ? { allowRepeatReceipt: true } : {}),
      ...(prefill?.readingId ? { readingId: prefill.readingId } : {}),
    };
    setPending(true);
    setError(null);
    const response = await api(
      correcting ? `/api/v1/books/${book.id}/entries/${correcting.id}/correct` : `/api/v1/books/${book.id}/entries`,
      { method: "POST", body: JSON.stringify(correcting ? { id: cancelId.current, reason: text("reason") || null, replacement: record } : record) },
      // A new record carries its own id, so it is safe to keep on the phone after a short wait (ADR-115).
      correcting ? {} : { waitMs: 10_000 },
    ).catch(() => null);
    if (!response) {
      // No network. A new record waits on this phone and goes when the network is back; a correction needs the book.
      if (correcting) {
        setPending(false);
        setError(offline("correctNeedsNetwork"));
        return;
      }
      const kept = await keep({ id: record.id, userId: me.user.id, spaceId: book.id, bookName: book.name, currency: book.currency, personName: record.personName, payload: record }).catch(() => null);
      if (!kept) {
        setPending(false);
        setError(t("failed"));
        return;
      }
      // The record waits on the phone with the receipt attached, so the kept receipt itself is done.
      if (keptId) await removeReceipt(me.user.id, keptId).catch(() => undefined);
      router.push(`/me/spaces/${book.id}`);
      return;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok && payload?.error?.code === "RECEIPT_REPEATED") {
      // The person decides: the same receipt may honestly cover two records.
      setPending(false);
      setRepeat(payload.error.message);
      return;
    }
    if (!response.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("failed"));
      return;
    }
    if (keptId) await removeReceipt(me.user.id, keptId).catch(() => undefined);
    router.push(correcting ? `/me/spaces/${book.id}/records/${newId.current}` : `/me/spaces/${book.id}`);
  }

  const personLabel = loanKind ? t("fields.personLoan") : mode === "in" ? t("fields.personIn") : t("fields.personOut");
  return (
    <>
      <PageHeader title={correcting ? t("correctTitle") : t(`newTitle.${mode}`)} description={book.name} />
      {prefill ? (
        <Card className="space-y-1" data-testid="prefill-note">
          <p className="text-sm font-medium">{prefill.source === "receipt" ? prefillT("filledFromReceipt") : prefill.source === "file" ? prefillT("fileAttachedType") : prefillT("filledFromVoice")}</p>
          {prefill.check.length ? <p className="text-sm text-muted">{prefillT("checkMarked")}</p> : null}
          {prefill.notices.map((notice) => (
            <p key={notice} className="text-sm text-warning" role="status">
              {notice}
            </p>
          ))}
        </Card>
      ) : null}
      {kept.length ? (
        <p className="text-sm text-muted" data-testid="receipt-attached">
          {prefillT("receiptAttached")}
        </p>
      ) : null}
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
          {prefill ? (
            <FormField id="record-kind" label={t("list.kind")} hint={check("kind")}>
              <Select id="record-kind" value={mode} onChange={(event) => setMode(event.currentTarget.value as Mode)}>
                {MODES.map((item) => (
                  <option key={item} value={item}>
                    {t(`newTitle.${item}`)}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          {mode === "repay" ? (
            owed === null ? (
              <Skeleton className="h-10 w-full" />
            ) : settleChoices.length === 0 ? (
              <p className="text-sm text-muted">{t("noOwed")}</p>
            ) : (
              <FormField id="record-settles" label={t("fields.settles")}>
                <Select id="record-settles" name="settles" defaultValue={correcting?.settlesEntryId ?? settleChoices[0]?.id} required>
                  {settleChoices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(item.kind === "lend" ? "fields.settlesLend" : "fields.settlesBorrow", { name: item.person?.name ?? t("fields.someone"), left: money(item.outstandingMinor ?? item.amountMinor) })}
                    </option>
                  ))}
                </Select>
              </FormField>
            )
          ) : null}
          <FormField id="record-amount" label={t("fields.amount", { currency: book.currency })} hint={check("amount")}>
            <Input id="record-amount" name="amount" inputMode="decimal" autoComplete="off" required defaultValue={correcting ? amountText(BigInt(correcting.amountMinor), book.currency) : (prefill?.values.amount ?? "")} />
          </FormField>
          <FormField id="record-when" label={t("fields.when")} hint={check("when")}>
            <Input id="record-when" name="when" type="datetime-local" required defaultValue={correcting ? toLocal(correcting.occurredAt) : (prefill?.values.when ?? nowLocal())} max={nowLocal()} />
          </FormField>
          {mode === "repay" ? null : (
            <FormField id="record-person" label={personLabel} hint={check("person")}>
              <Input id="record-person" name="person" list="record-people" maxLength={120} autoComplete="off" required={loanKind} defaultValue={correcting?.person?.name ?? prefill?.values.person ?? ""} />
              <datalist id="record-people">
                {people.map((person) => (
                  <option key={person.id} value={person.name} />
                ))}
              </datalist>
            </FormField>
          )}
          {mode === "in" || mode === "out" ? (
            <FormField id="record-category" label={t("fields.category")} hint={check("category")}>
              <Select id="record-category" name="category" defaultValue={correcting?.category?.id ?? (usableCategories.some((category) => category.id === prefill?.values.categoryId) ? prefill?.values.categoryId : "")}>
                <option value="">{t("fields.noCategory")}</option>
                {usableCategories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : null}
          {loanKind ? (
            <FormField id="record-due" label={t("fields.dueOn")}>
              <Input id="record-due" name="dueOn" type="date" defaultValue={correcting?.dueOn ?? ""} />
            </FormField>
          ) : null}
          <FormField id="record-note" label={t("fields.note")} hint={check("note")}>
            <Textarea id="record-note" name="note" maxLength={300} rows={2} defaultValue={correcting?.note ?? prefill?.values.note ?? ""} />
          </FormField>
          <FormField id="record-reference" label={t("fields.reference")} hint={check("reference")}>
            <Input id="record-reference" name="reference" maxLength={80} autoComplete="off" defaultValue={correcting?.reference ?? prefill?.values.reference ?? ""} />
          </FormField>
          <div className="space-y-1.5">
            <p className="text-sm font-medium" id="record-proof">
              {proofT("label")}
            </p>
            <p className="text-xs text-muted">{proofT("hint")}</p>
            <ProofPicker
              bookId={book.id}
              items={added}
              already={kept.length}
              onAdd={(proof) => setAdded((current) => (current.some((item) => item.id === proof.id) ? current : [...current, proof]))}
              onRemove={(id) => setAdded((current) => current.filter((item) => item.id !== id))}
            />
          </div>
          {correcting ? (
            <FormField id="record-reason" label={t("fields.reason")}>
              <Input id="record-reason" name="reason" maxLength={200} autoComplete="off" />
            </FormField>
          ) : null}
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          {repeat ? (
            <div className="space-y-2 rounded-card border border-warning bg-warning-bg p-3" role="alert">
              <p className="text-sm text-warning">{repeat}</p>
              <button type="submit" className={buttonVariants({ variant: "secondary", size: "sm" })} onClick={() => (allowRepeat.current = true)}>
                {prefillT("addAnyway")}
              </button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={pending} pendingLabel={t("saving")} disabled={mode === "repay" && settleChoices.length === 0}>
              {correcting ? t("saveCorrection") : t("save")}
            </SubmitButton>
            <Link href={back} className={buttonVariants({ variant: "ghost" })}>
              {t("cancel")}
            </Link>
          </div>
        </SafeForm>
      </Card>
    </>
  );
}

export default function NewRecordPage() {
  return (
    <Suspense>
      <RecordForm />
    </Suspense>
  );
}
