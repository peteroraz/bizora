"use client";

import { parseAmount, amountText } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, PageHeader, SafeForm, Select, Skeleton, SubmitButton, Textarea } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { useMe } from "../../../../me-context";
import { type Book, BookMissing, type Category, type Person, useBook } from "../../book-setup";
import { type Entry, type EntryKind, nowLocal, toLocal, useRecordText } from "../shared";

type Mode = "in" | "out" | "lend" | "borrow" | "repay";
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
  const [owed, setOwed] = useState<Entry[] | null>(null);

  useEffect(() => {
    if (!corrects) return;
    void api(`/api/v1/books/${id}/entries/${corrects}`)
      .then(async (response) => setOld(response.ok ? (await response.json()).data.entry : "missing"))
      .catch(() => setOld("missing"));
  }, [corrects, id]);

  const requested = search.get("kind") as Mode | null;
  const mode: Mode = corrects && old && old !== "missing" ? modeOf(old.kind) : requested && MODES.includes(requested) ? requested : "out";

  useEffect(() => {
    if (mode !== "repay") return;
    void api(`/api/v1/books/${id}/owed`)
      .then(async (response) => setOwed(response.ok ? (await response.json()).data.items : []))
      .catch(() => setOwed([]));
  }, [id, mode]);

  if (loaded === null || (corrects && old === null)) return <Skeleton className="h-60 w-full" />;
  if (loaded === "missing" || (corrects && old === "missing")) return <BookMissing />;
  const correcting = corrects && old && old !== "missing" ? old : null;
  return <Form book={loaded.book} categories={loaded.categories} people={loaded.people} mode={mode} correcting={correcting} owed={owed} />;
}

function Form({ book, categories, people, mode, correcting, owed }: { book: Book; categories: Category[]; people: Person[]; mode: Mode; correcting: Entry | null; owed: Entry[] | null }) {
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
      router.push(`/me/spaces/${book.id}`);
      return;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      setPending(false);
      setError(payload?.error?.message ?? t("failed"));
      return;
    }
    router.push(correcting ? `/me/spaces/${book.id}/records/${newId.current}` : `/me/spaces/${book.id}`);
  }

  const personLabel = loanKind ? t("fields.personLoan") : mode === "in" ? t("fields.personIn") : t("fields.personOut");
  return (
    <>
      <PageHeader title={correcting ? t("correctTitle") : t(`newTitle.${mode}`)} description={book.name} />
      <Card>
        <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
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
          <FormField id="record-amount" label={t("fields.amount", { currency: book.currency })}>
            <Input id="record-amount" name="amount" inputMode="decimal" autoComplete="off" required defaultValue={correcting ? amountText(BigInt(correcting.amountMinor), book.currency) : ""} />
          </FormField>
          <FormField id="record-when" label={t("fields.when")}>
            <Input id="record-when" name="when" type="datetime-local" required defaultValue={correcting ? toLocal(correcting.occurredAt) : nowLocal()} max={nowLocal()} />
          </FormField>
          {mode === "repay" ? null : (
            <FormField id="record-person" label={personLabel}>
              <Input id="record-person" name="person" list="record-people" maxLength={120} autoComplete="off" required={loanKind} defaultValue={correcting?.person?.name ?? ""} />
              <datalist id="record-people">
                {people.map((person) => (
                  <option key={person.id} value={person.name} />
                ))}
              </datalist>
            </FormField>
          )}
          {mode === "in" || mode === "out" ? (
            <FormField id="record-category" label={t("fields.category")}>
              <Select id="record-category" name="category" defaultValue={correcting?.category?.id ?? ""}>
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
          <FormField id="record-note" label={t("fields.note")}>
            <Textarea id="record-note" name="note" maxLength={300} rows={2} defaultValue={correcting?.note ?? ""} />
          </FormField>
          <FormField id="record-reference" label={t("fields.reference")}>
            <Input id="record-reference" name="reference" maxLength={80} autoComplete="off" defaultValue={correcting?.reference ?? ""} />
          </FormField>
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
