"use client";

import { Button, Card, FormField, Input, SafeForm, Skeleton, SubmitButton, Textarea } from "@bizora/ui";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { formatPhone } from "@/i18n/format";
import { api } from "../../../../../../../lib/api";
import { uploadProof } from "../../../../../proof";
import { BookHeader, BookMissing, send, useBook } from "../../../book-setup";
import type { ListDetail } from "../../collection-types";

type Preview = { added: number; already: number; preview: { name: string; phone: string | null; inBook: boolean }[]; problems: { line: number; text: string; problem: string }[]; list: ListDetail | null };

/**
 * One of a book's lists (ADR-143): the people on it, and adding more by pasting names (from WhatsApp, say) or from a
 * CSV, Excel or Word file. Names already in the book are the same people. A pasted list is checked before it is added.
 */
export default function BookListPage() {
  const { id, listId } = useParams<{ id: string; listId: string }>();
  const t = useTranslations("me.collections.list");
  const { loaded } = useBook(id);
  const [list, setList] = useState<ListDetail | null | "missing">(null);
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [renaming, setRenaming] = useState(false);

  const load = useCallback(async () => {
    const response = await api(`/api/v1/books/${id}/lists/${listId}`).catch(() => null);
    setList(response?.ok ? (await response.json()).data.list : "missing");
  }, [id, listId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loaded === null || list === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing" || list === "missing") return <BookMissing />;
  const { book } = loaded;
  const canEdit = book.status === "active" && book.permissions.includes("book.collect");

  async function check() {
    setPending(true);
    setMessage(null);
    const result = await send(`/api/v1/books/${id}/lists/${listId}/people`, "POST", { text, dryRun: true });
    setPending(false);
    if (result.error !== null) return setMessage({ text: result.error || t("failed"), error: true });
    setPreview(result.data as unknown as Preview);
  }

  async function add(body: object) {
    setPending(true);
    setMessage(null);
    const result = await send(`/api/v1/books/${id}/lists/${listId}/people`, "POST", body);
    setPending(false);
    if (result.error !== null) return setMessage({ text: result.error || t("failed"), error: true });
    const data = result.data as unknown as Preview;
    setList(data.list);
    setPreview(null);
    setText("");
    setMessage({ text: t("added", { count: data.added }), error: false });
  }

  async function fromFile(file: File) {
    setPending(true);
    setMessage({ text: t("fileReading"), error: false });
    const uploaded = await uploadProof(id, file, file.name);
    if (!("proof" in uploaded)) {
      setPending(false);
      return setMessage({ text: t("failed"), error: true });
    }
    const response = await api(`/api/v1/books/${id}/lists/${listId}/files/${uploaded.proof.id}`, { method: "POST", body: "{}" }, { waitMs: 60_000 }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setPending(false);
    if (!response?.ok) return setMessage({ text: body?.error?.message ?? t("failed"), error: true });
    setList(body.data.list);
    setMessage({ text: t("added", { count: body.data.added }), error: false });
  }

  async function remove(personId: string, name: string) {
    const result = await send(`/api/v1/books/${id}/lists/${listId}/people/${personId}`, "DELETE");
    if (result.error !== null) return setMessage({ text: result.error || t("failed"), error: true });
    setList(result.data!.list as ListDetail);
    setMessage({ text: t("removed", { name }), error: false });
  }

  async function rename(event: React.FormEvent<HTMLFormElement>) {
    const name = String(new FormData(event.currentTarget).get("name") ?? "");
    const result = await send(`/api/v1/books/${id}/lists/${listId}`, "PATCH", { name });
    if (result.error !== null) return setMessage({ text: result.error || t("failed"), error: true });
    setList(result.data!.list as ListDetail);
    setRenaming(false);
  }

  const current = list;
  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${id}/collections`, label: t("back") }} />
      {renaming ? (
        <SafeForm className="flex flex-wrap items-end gap-2" pending={false} onSubmit={rename}>
          <FormField id="rename-list" label={t("rename")}>
            <Input id="rename-list" name="name" defaultValue={current.name} maxLength={80} required />
          </FormField>
          <SubmitButton pending={false} pendingLabel={t("save")}>{t("save")}</SubmitButton>
        </SafeForm>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold" data-testid="list-name">
            {current.name}
          </h2>
          {canEdit ? (
            <Button size="sm" variant="ghost" onClick={() => setRenaming(true)}>
              {t("rename")}
            </Button>
          ) : null}
        </div>
      )}
      {message ? (
        <p className={message.error ? "text-sm text-danger" : "text-sm text-success"} role={message.error ? "alert" : "status"}>
          {message.text}
        </p>
      ) : null}

      <Card className="p-0">
        <p className="border-b border-border px-4 py-3 text-sm font-medium">{t("people")}</p>
        {current.people.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="list-people">
            {current.people.map((person) => (
              <li key={person.personId} className="flex items-center justify-between gap-3 px-4 py-2" data-testid="list-person">
                <span className="min-w-0">
                  <span className="block">{person.name}</span>
                  {person.phone ? <span className="block text-xs text-muted">{formatPhone(person.phone)}</span> : null}
                </span>
                {canEdit ? (
                  <Button size="sm" variant="ghost" onClick={() => void remove(person.personId, person.name)} aria-label={`${t("remove")}: ${person.name}`}>
                    {t("remove")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {canEdit && current.people.length > 0 ? <p className="text-xs text-muted">{t("removeNote")}</p> : null}

      {canEdit ? (
        <Card className="space-y-3">
          <h3 className="font-medium">{t("add")}</h3>
          <FormField id="list-paste" label={t("paste")} hint={t("pasteHint")}>
            <Textarea
              id="list-paste"
              rows={6}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setPreview(null);
              }}
            />
          </FormField>
          {preview ? (
            <div className="space-y-2 rounded-card border border-border p-3 text-sm" data-testid="list-preview">
              <p className="font-medium">{t("preview", { count: preview.preview.length })}</p>
              <ul className="space-y-0.5">
                {preview.preview.map((person, index) => (
                  <li key={index}>
                    {person.name}
                    {person.phone ? ` · ${formatPhone(person.phone)}` : ""} <span className="text-xs text-muted">({person.inBook ? t("inBook") : t("newPerson")})</span>
                  </li>
                ))}
              </ul>
              {preview.already ? <p className="text-muted">{t("already", { count: preview.already })}</p> : null}
              {preview.problems.map((problem) => (
                <p key={problem.line} className="text-warning">
                  {t("line", { line: problem.line, text: problem.text, problem: t(`problems.${problem.problem}`) })}
                </p>
              ))}
              <Button disabled={pending || preview.preview.length === 0} onClick={() => void add({ text })}>
                {pending ? t("adding") : t("confirm")}
              </Button>
            </div>
          ) : (
            <Button variant="secondary" disabled={pending || !text.trim()} onClick={() => void check()}>
              {t("check")}
            </Button>
          )}
          <FormField id="list-file" label={t("file")} hint={t("fileHint")}>
            <Input
              id="list-file"
              type="file"
              accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={pending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void fromFile(file);
                event.target.value = "";
              }}
            />
          </FormField>
        </Card>
      ) : null}
    </>
  );
}
