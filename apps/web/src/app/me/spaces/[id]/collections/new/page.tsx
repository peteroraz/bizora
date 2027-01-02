"use client";

import { COLLECTION_REPEATS, parseAmount, type CollectionRepeat } from "@bizora/contracts";
import { buttonVariants, Card, FormField, Input, SafeForm, Select, Skeleton, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../../../../../lib/api";
import { BookHeader, BookMissing, send, useBook } from "../../book-setup";
import type { BookListView } from "../collection-types";

const todayIn = (timeZone?: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timeZone ?? "Africa/Lagos" }).format(new Date());

/** Start a collection (ADR-143): a name, the list, a set amount or any amount, how often, and from when. */
export default function NewCollectionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const t = useTranslations("me.collections");
  const f = useTranslations("me.collections.form");
  const { loaded } = useBook(id);
  const [lists, setLists] = useState<BookListView[] | null>(null);
  const [fixed, setFixed] = useState(true);
  const [recordId] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api(`/api/v1/books/${id}/lists`)
      .then(async (response) => (response.ok ? setLists((await response.json()).data.items) : setLists([])))
      .catch(() => setLists([]));
  }, [id]);

  if (loaded === null || lists === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") return <BookMissing />;
  const { book, categories } = loaded;
  const incoming = categories.filter((category) => !category.archived && category.direction !== "out");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    const form = new FormData(event.currentTarget);
    let amountMinor: string | null = null;
    if (fixed) {
      const amount = parseAmount(String(form.get("amount") ?? ""), book.currency);
      if (!amount || amount <= 0n) return setError(f("badAmount"));
      amountMinor = amount.toString();
    }
    setPending(true);
    setError(null);
    const result = await send(`/api/v1/books/${id}/collections`, "POST", {
      id: recordId,
      listId: String(form.get("listId")),
      name: String(form.get("name") ?? ""),
      amountMinor,
      repeat: String(form.get("repeat")) as CollectionRepeat,
      startsOn: String(form.get("startsOn")),
      categoryId: String(form.get("categoryId") ?? "") || null,
    });
    setPending(false);
    if (result.error !== null) return setError(result.error || f("failed"));
    router.push(`/me/spaces/${id}/collections/${recordId}`);
  }

  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${id}/collections`, label: t("title") }} />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{f("title")}</h2>
        <p className="text-sm text-muted">{f("lead")}</p>
      </div>
      {lists.length === 0 ? (
        <Card className="space-y-3">
          <p>{f("needList")}</p>
          <Link href={`/me/spaces/${id}/collections`} className={buttonVariants({ variant: "secondary" })}>
            {t("newList")}
          </Link>
        </Card>
      ) : (
        <Card>
          <SafeForm className="space-y-4" pending={pending} onSubmit={onSubmit}>
            <FormField id="collection-name" label={f("name")} hint={f("nameHint")}>
              <Input id="collection-name" name="name" maxLength={80} required autoComplete="off" />
            </FormField>
            <FormField id="collection-list" label={f("list")}>
              <Select id="collection-list" name="listId" required defaultValue={lists.length === 1 ? lists[0]!.id : ""}>
                <option value="" disabled>
                  {f("chooseList")}
                </option>
                {lists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name} ({t("people", { count: list.people })})
                  </option>
                ))}
              </Select>
            </FormField>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{f("amountKind")}</legend>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="amountKind" checked={fixed} onChange={() => setFixed(true)} /> {f("fixed")}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="amountKind" checked={!fixed} onChange={() => setFixed(false)} /> {f("open")}
                </label>
              </div>
            </fieldset>
            {fixed ? (
              <FormField id="collection-amount" label={f("amount", { currency: book.currency })}>
                <Input id="collection-amount" name="amount" inputMode="decimal" autoComplete="off" required />
              </FormField>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="collection-repeat" label={f("repeat")}>
                <Select id="collection-repeat" name="repeat" defaultValue="once">
                  {COLLECTION_REPEATS.map((value) => (
                    <option key={value} value={value}>
                      {t(`repeat.${value}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="collection-start" label={f("startsOn")}>
                <Input id="collection-start" name="startsOn" type="date" defaultValue={todayIn(book.timeZone)} required />
              </FormField>
            </div>
            {incoming.length ? (
              <FormField id="collection-category" label={f("category")}>
                <Select id="collection-category" name="categoryId" defaultValue="">
                  <option value="">{f("noCategory")}</option>
                  {incoming.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : null}
            {error ? (
              <p className="text-sm text-danger" role="alert">
                {error}
              </p>
            ) : null}
            <SubmitButton pending={pending} pendingLabel={f("saving")}>
              {f("save")}
            </SubmitButton>
          </SafeForm>
        </Card>
      )}
    </>
  );
}
