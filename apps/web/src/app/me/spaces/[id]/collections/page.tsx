"use client";

import { Badge, Button, buttonVariants, Card, EmptyState, FormField, Input, SafeForm, Skeleton, SubmitButton } from "@bizora/ui";
import { Plus, Users } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatCurrency, formatDay } from "@/i18n/format";
import { api } from "../../../../../lib/api";
import { BookHeader, BookMissing, send, useBook } from "../book-setup";
import type { BookCollectionView, BookListView } from "./collection-types";

/**
 * A book's collections (ADR-143): rent, dues or a levy from a list of people, with the round now and what came in;
 * and the book's lists, kept and used again.
 */
export default function CollectionsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const t = useTranslations("me.collections");
  const locale = useFormatLocale();
  const { loaded } = useBook(id);
  const [collections, setCollections] = useState<BookCollectionView[] | null>(null);
  const [lists, setLists] = useState<BookListView[] | null>(null);
  const [making, setMaking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, l] = await Promise.all([api(`/api/v1/books/${id}/collections`).catch(() => null), api(`/api/v1/books/${id}/lists`).catch(() => null)]);
    if (c?.ok) setCollections((await c.json()).data.items);
    if (l?.ok) setLists((await l.json()).data.items);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loaded === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") return <BookMissing />;
  const { book } = loaded;
  const canMake = book.status === "active" && book.permissions.includes("book.collect");
  const money = (minor: string) => formatCurrency(BigInt(minor), book.currency, locale);

  async function makeList(event: React.FormEvent<HTMLFormElement>) {
    const name = String(new FormData(event.currentTarget).get("name") ?? "");
    setPending(true);
    setError(null);
    const result = await send(`/api/v1/books/${id}/lists`, "POST", { name });
    setPending(false);
    if (result.error !== null) return setError(result.error || t("list.failed"));
    router.push(`/me/spaces/${id}/collections/lists/${(result.data!.list as { id: string }).id}`);
  }

  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${id}`, label: book.name }} />
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {canMake ? (
        <Link href={`/me/spaces/${id}/collections/new`} className={buttonVariants()} data-testid="new-collection">
          <Plus className="h-4 w-4" aria-hidden="true" /> {t("new")}
        </Link>
      ) : null}

      {collections === null ? (
        <Skeleton className="h-32 w-full" />
      ) : collections.length === 0 ? (
        <EmptyState title={t("none")} description={t("noneLead")} />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="collection-list">
            {collections.map((item) => (
              <li key={item.id}>
                <Link href={`/me/spaces/${id}/collections/${item.id}`} className="block space-y-1 px-4 py-3 hover:bg-sidebar" data-testid="collection">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block font-medium">{item.name}</span>
                      <span className="block text-sm text-muted">
                        {[item.listName, t(`repeat.${item.repeat}`), item.amountMinor ? t("each", { amount: money(item.amountMinor) }) : t("anyAmount")].join(" · ")}
                      </span>
                    </span>
                    {item.closed ? <Badge tone="neutral">{t("closed")}</Badge> : null}
                  </span>
                  {item.current ? (
                    <span className="block text-sm">
                      <span className="font-medium tabular-nums">
                        {item.current.expectedMinor
                          ? t("collected", { collected: money(item.current.collectedMinor), expected: money(item.current.expectedMinor) })
                          : t("collectedOpen", { collected: money(item.current.collectedMinor) })}
                      </span>
                      <span className="block text-xs text-muted">
                        {item.repeat !== "once" ? `${t("roundOf", { day: formatDay(item.current.startsOn, locale) })} · ` : ""}
                        {t("counts", { paid: item.current.counts.paid, part: item.current.counts.part, notPaid: item.current.counts.not_paid })}
                      </span>
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold">{t("lists")}</h2>
          <p className="text-sm text-muted">{t("listsLead")}</p>
        </div>
        {lists === null ? (
          <Skeleton className="h-20 w-full" />
        ) : lists.length === 0 ? (
          <p className="text-sm text-muted">{t("noLists")}</p>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-border" data-testid="book-lists">
              {lists.map((list) => (
                <li key={list.id}>
                  <Link href={`/me/spaces/${id}/collections/lists/${list.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-sidebar">
                    <span className="flex items-center gap-2 font-medium">
                      <Users className="h-4 w-4 text-muted" aria-hidden="true" /> {list.name}
                    </span>
                    <span className="text-sm text-muted">{t("people", { count: list.people })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {canMake ? (
          making ? (
            <Card>
              <SafeForm className="space-y-3" pending={pending} onSubmit={makeList}>
                <FormField id="list-name" label={t("listName")} hint={t("listNameHint")}>
                  <Input id="list-name" name="name" maxLength={80} required autoComplete="off" />
                </FormField>
                {error ? (
                  <p className="text-sm text-danger" role="alert">
                    {error}
                  </p>
                ) : null}
                <SubmitButton pending={pending} pendingLabel={t("createList")}>{t("createList")}</SubmitButton>
              </SafeForm>
            </Card>
          ) : (
            <Button variant="secondary" onClick={() => setMaking(true)} data-testid="new-list">
              <Plus className="h-4 w-4" aria-hidden="true" /> {t("newList")}
            </Button>
          )
        ) : null}
      </section>
    </>
  );
}
