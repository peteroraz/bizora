"use client";

import { amountText, parseAmount, type VoiceRecordReading } from "@bizora/contracts";
import { Button, Card, FormField, Input, PageHeader, Select } from "@bizora/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../../../../lib/api";
import { keep } from "../../../../../../lib/offline/books-outbox";
import { useMe } from "../../../../me-context";
import type { Book, Category } from "../../book-setup";
import { type Entry, type EntryKind, useRecordText } from "../shared";
import type { FileFound, Mode } from "./prefill";
import { whenFrom } from "./when";

const MODES: Mode[] = ["in", "out", "lend", "borrow", "repay"];

type Row = {
  id: string;
  recordId: string;
  include: boolean;
  mode: Mode;
  amount: string;
  when: string;
  person: string;
  categoryId: string;
  note: string;
  settles: string;
  check: Set<string>;
  state: "waiting" | "saved" | "kept" | "failed";
  error: string | null;
};

function rowFrom(reading: { id: string; fields: VoiceRecordReading }, currency: string): Row {
  const { fields } = reading;
  const kind = (fields.kind.value ?? "out") as EntryKind;
  const mode: Mode = kind === "repay_in" || kind === "repay_out" ? "repay" : kind;
  const check = new Set<string>();
  for (const [field, name] of [
    ["kind", "kind"],
    ["amount", "amount"],
  ] as const) {
    if (fields[field].confidence !== "sure") check.add(name);
  }
  const { when, capped } = whenFrom(fields.date.value, null);
  if (fields.date.confidence !== "sure" || capped) check.add("when");
  if (fields.personName.confidence === "check") check.add("person");
  if (fields.category.confidence === "check") check.add("category");
  if (fields.note.confidence === "check") check.add("note");
  return {
    id: reading.id,
    recordId: crypto.randomUUID(),
    include: true,
    mode,
    amount: fields.amount.value ? amountText(BigInt(fields.amount.value), currency) : "",
    when,
    person: fields.personName.value ?? "",
    categoryId: fields.category.value ?? "",
    note: fields.note.value ?? "",
    settles: "",
    check,
    state: "waiting",
    error: null,
  };
}

/**
 * The records Bukzora found in a voice note, Word, Excel or CSV file (ADR-140), to check and save together. Each saved
 * record keeps the file, unchanged, as its proof, and carries its own id, so saving twice saves each once; with no
 * network the rest wait on this phone (ADR-115).
 */
export function FileRecords({ book, categories, found }: { book: Book; categories: Category[]; found: FileFound }) {
  const t = useTranslations("me.fileRecords");
  const prefillT = useTranslations("me.prefill");
  const { t: recordT, money } = useRecordText(book.currency);
  const router = useRouter();
  const me = useMe();
  const [rows, setRows] = useState<Row[]>(() => found.records.map((record) => rowFrom(record, book.currency)));
  const [owed, setOwed] = useState<Entry[] | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const saving = useRef(false);
  const wantsOwed = rows.some((row) => row.mode === "repay");
  useEffect(() => {
    if (!wantsOwed || owed !== null) return;
    void api(`/api/v1/books/${book.id}/owed`)
      .then(async (response) => setOwed(response.ok ? (await response.json()).data.items : []))
      .catch(() => setOwed([]));
  }, [book.id, owed, wantsOwed]);

  const change = (id: string, patch: Partial<Row>) => setRows((list) => list.map((row) => (row.id === id ? { ...row, ...patch, check: patch.check ?? row.check, error: null } : row)));
  const chosen = rows.filter((row) => row.include && row.state !== "saved" && row.state !== "kept");

  /** The record to send, or the reason it can't be sent yet. */
  function recordOf(row: Row): { record: { id: string; amountMinor: string; personName: string | null } & Record<string, unknown> } | { error: string } {
    const amount = parseAmount(row.amount, book.currency);
    if (amount === null || amount <= 0n) return { error: recordT("amountInvalid") };
    if ((row.mode === "lend" || row.mode === "borrow") && !row.person.trim()) return { error: t("needsPerson") };
    let kind: EntryKind = row.mode === "repay" ? "repay_in" : row.mode;
    if (row.mode === "repay") {
      const item = (owed ?? []).find((entry) => entry.id === row.settles);
      if (!item) return { error: t("needsSettles") };
      kind = item.kind === "borrow" ? "repay_out" : "repay_in";
    }
    const when = new Date(row.when);
    if (Number.isNaN(when.getTime())) return { error: t("needsWhen") };
    return {
      record: {
        id: row.recordId,
        kind,
        amountMinor: amount.toString(),
        occurredAt: when.toISOString(),
        personName: row.mode === "repay" ? null : row.person.trim() || null,
        categoryId: row.mode === "repay" ? null : row.categoryId || null,
        note: row.note.trim() || null,
        settlesEntryId: row.mode === "repay" ? row.settles : null,
        evidenceIds: [found.evidenceId],
        // One file honestly covers every record in it.
        allowRepeatReceipt: true,
        readingId: row.id,
      },
    };
  }

  async function saveAll() {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setMessage(null);
    let offline = false;
    let failed = 0;
    for (const row of chosen) {
      const built = recordOf(row);
      if ("error" in built) {
        failed += 1;
        setRows((list) => list.map((item) => (item.id === row.id ? { ...item, state: "failed", error: built.error } : item)));
        continue;
      }
      const record = built.record;
      const response = offline ? null : await api(`/api/v1/books/${book.id}/entries`, { method: "POST", body: JSON.stringify(record) }, { waitMs: 10_000 }).catch(() => null);
      if (!response) {
        // No network: this and the rest wait on the phone and go when the network is back, once.
        offline = true;
        const kept = await keep({ id: record.id, userId: me.user.id, spaceId: book.id, bookName: book.name, currency: book.currency, personName: record.personName, payload: record }).catch(() => null);
        setRows((list) => list.map((item) => (item.id === row.id ? { ...item, state: kept ? "kept" : "failed", error: kept ? null : recordT("failed") } : item)));
        if (!kept) failed += 1;
        continue;
      }
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        failed += 1;
        setRows((list) => list.map((item) => (item.id === row.id ? { ...item, state: "failed", error: payload?.error?.message ?? recordT("failed") } : item)));
        continue;
      }
      setRows((list) => list.map((item) => (item.id === row.id ? { ...item, state: "saved" } : item)));
    }
    saving.current = false;
    setPending(false);
    if (failed === 0) {
      router.push(`/me/spaces/${book.id}`);
      return;
    }
    setMessage(t("someNotSaved", { count: failed }));
  }

  const direction = (mode: Mode) => (mode === "in" || mode === "borrow" ? "in" : "out");
  return (
    <>
      <PageHeader title={t("title")} description={book.name} />
      <Card className="space-y-1" data-testid="file-records-note">
        <p className="text-sm font-medium">{t("found", { count: found.records.length, name: found.name })}</p>
        <p className="text-sm text-muted">{t("lead")}</p>
        {found.more ? (
          <p className="text-sm text-warning" role="status">
            {t("more")}
          </p>
        ) : null}
        {found.notices.map((notice) => (
          <p key={notice} className="text-sm text-warning" role="status">
            {notice}
          </p>
        ))}
      </Card>
      <ol className="space-y-3" data-testid="file-records">
        {rows.map((row, index) => {
          const hint = (field: string) => (row.check.has(field) ? prefillT("check") : undefined);
          const usable = categories.filter((category) => !category.archived && (category.direction === "both" || category.direction === direction(row.mode)));
          const done = row.state === "saved" || row.state === "kept";
          const settleChoices = (owed ?? []).filter((entry) => entry.kind === "lend" || entry.kind === "borrow");
          return (
            <li key={row.id}>
              <Card className={`space-y-3 ${row.include || done ? "" : "opacity-60"}`} data-testid="file-record">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-medium">{t("recordOf", { n: index + 1, count: rows.length })}</p>
                  {done ? (
                    <span className="text-sm text-success">{row.state === "saved" ? t("saved") : t("kept")}</span>
                  ) : (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={row.include} onChange={(event) => change(row.id, { include: event.currentTarget.checked })} />
                      {t("include")}
                    </label>
                  )}
                </div>
                {row.include && !done ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField id={`kind-${row.id}`} label={recordT("list.kind")} hint={hint("kind")}>
                      <Select id={`kind-${row.id}`} value={row.mode} onChange={(event) => change(row.id, { mode: event.currentTarget.value as Mode })}>
                        {MODES.map((mode) => (
                          <option key={mode} value={mode}>
                            {recordT(`newTitle.${mode}`)}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField id={`amount-${row.id}`} label={recordT("fields.amount", { currency: book.currency })} hint={hint("amount")}>
                      <Input id={`amount-${row.id}`} inputMode="decimal" value={row.amount} onChange={(event) => change(row.id, { amount: event.currentTarget.value })} />
                    </FormField>
                    <FormField id={`when-${row.id}`} label={recordT("fields.when")} hint={hint("when")}>
                      <Input id={`when-${row.id}`} type="datetime-local" value={row.when} onChange={(event) => change(row.id, { when: event.currentTarget.value })} />
                    </FormField>
                    {row.mode === "repay" ? (
                      <FormField id={`settles-${row.id}`} label={recordT("fields.settles")}>
                        <Select id={`settles-${row.id}`} value={row.settles} onChange={(event) => change(row.id, { settles: event.currentTarget.value })}>
                          <option value="">{t("chooseSettles")}</option>
                          {settleChoices.map((entry) => (
                            <option key={entry.id} value={entry.id}>
                              {recordT(entry.kind === "lend" ? "fields.settlesLend" : "fields.settlesBorrow", { name: entry.person?.name ?? recordT("fields.someone"), left: money(entry.outstandingMinor ?? entry.amountMinor) })}
                            </option>
                          ))}
                        </Select>
                      </FormField>
                    ) : (
                      <FormField id={`person-${row.id}`} label={row.mode === "lend" || row.mode === "borrow" ? recordT("fields.personLoan") : row.mode === "in" ? recordT("fields.personIn") : recordT("fields.personOut")} hint={hint("person")}>
                        <Input id={`person-${row.id}`} value={row.person} maxLength={120} onChange={(event) => change(row.id, { person: event.currentTarget.value })} />
                      </FormField>
                    )}
                    {row.mode !== "repay" ? (
                      <FormField id={`category-${row.id}`} label={recordT("fields.category")} hint={hint("category")}>
                        <Select id={`category-${row.id}`} value={row.categoryId} onChange={(event) => change(row.id, { categoryId: event.currentTarget.value })}>
                          <option value="">{recordT("fields.noCategory")}</option>
                          {usable.map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                        </Select>
                      </FormField>
                    ) : null}
                    <FormField id={`note-${row.id}`} label={recordT("fields.note")} hint={hint("note")}>
                      <Input id={`note-${row.id}`} value={row.note} maxLength={300} onChange={(event) => change(row.id, { note: event.currentTarget.value })} />
                    </FormField>
                  </div>
                ) : null}
                {row.error ? (
                  <p className="text-sm text-danger" role="alert">
                    {row.error}
                  </p>
                ) : null}
              </Card>
            </li>
          );
        })}
      </ol>
      <p className="text-sm text-muted">{t("fileKept")}</p>
      {message ? (
        <p className="text-sm text-danger" role="alert">
          {message}
        </p>
      ) : null}
      <Button onClick={() => void saveAll()} disabled={pending || chosen.length === 0} data-testid="file-records-save">
        {pending ? t("saving") : t("save", { count: chosen.length })}
      </Button>
    </>
  );
}
