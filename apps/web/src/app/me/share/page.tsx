"use client";

import { Card, EmptyState, PageHeader, Skeleton } from "@bizora/ui";
import { BookOpen } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { useMe } from "../me-context";
import { SHARE_CACHE, SHARED_RECEIPT } from "../../../lib/offline/share";

type BookItem = { id: string; name: string; role: string; type: string; currency: string };

/**
 * A receipt shared from another app (Android: Share › Bukzora, ADR-116). The service worker kept the file on the
 * phone; the person picks the book, and the receipt opens there to be read and checked.
 */
export default function SharePage() {
  const t = useTranslations("me.share");
  const types = useTranslations("me.types");
  const meT = useTranslations("me");
  const me = useMe();
  const [shared, setShared] = useState<boolean | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [books, setBooks] = useState<BookItem[] | null>(null);

  useEffect(() => {
    void (async () => {
      const found = typeof caches !== "undefined" ? await caches.open(SHARE_CACHE).then((cache) => cache.match(SHARED_RECEIPT)).catch(() => undefined) : undefined;
      setShared(Boolean(found));
      setFileName(found ? decodeURIComponent(found.headers.get("x-file-name") ?? "") || null : null);
      if (!found || !me.features.my_books) return;
      const response = await api("/api/v1/books").catch(() => null);
      const items = response?.ok ? ((await response.json()).data.items as BookItem[]) : [];
      setBooks(items.filter((item) => item.role !== "viewer" && item.role !== "auditor"));
    })();
  }, [me.features.my_books]);

  if (!me.features.my_books) return <EmptyState title={t("off")} description={meT("off.body")} />;
  if (shared === null) return <Skeleton className="h-40 w-full" />;
  if (!shared) return <EmptyState title={t("title")} description={t("none")} />;
  return (
    <>
      <PageHeader title={t("title")} description={t("lead")} />
      {fileName ? (
        <p className="truncate text-sm text-muted" data-testid="share-file">
          {t("file", { name: fileName })}
        </p>
      ) : null}
      {books === null ? <Skeleton className="h-24 w-full" /> : null}
      {books && books.length === 0 ? <p className="text-sm text-muted">{t("noBooks")}</p> : null}
      {books && books.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="share-books">
            {books.map((book) => (
              <li key={book.id}>
                <Link href={`/me/spaces/${book.id}/records/new?from=receipt&shared=1`} className="flex items-center gap-3 px-4 py-3 hover:bg-sidebar">
                  <BookOpen className="h-5 w-5 text-primary" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{book.name}</span>
                    <span className="block text-xs text-muted">
                      {types(book.type)} · {book.currency}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
