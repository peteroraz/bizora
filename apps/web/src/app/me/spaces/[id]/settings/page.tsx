"use client";

import { Skeleton } from "@bizora/ui";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { BookHeader, BookMissing, BookSettings, Categories, People, useBook } from "../book-setup";

/** Setting up a book (ADR-113): its categories, people and details. */
export default function BookSettingsPage() {
  const t = useTranslations("me");
  const { id } = useParams<{ id: string }>();
  const { loaded, load } = useBook(id);
  if (loaded === null) return <Skeleton className="h-40 w-full" />;
  if (loaded === "missing") return <BookMissing />;
  const { book } = loaded;
  const can = (permission: string) => book.permissions.includes(permission);
  return (
    <>
      <BookHeader book={book} back={{ href: `/me/spaces/${book.id}`, label: t("records.backToBook") }} />
      {book.description ? <p className="text-sm">{book.description}</p> : null}
      <Categories book={book} categories={loaded.categories} canAdd={can("book.record") && book.status === "active"} canManage={can("book.manage")} reload={load} />
      <People book={book} people={loaded.people} canEdit={can("book.record") && book.status === "active"} reload={load} />
      {can("book.manage") ? <BookSettings book={book} reload={load} /> : null}
    </>
  );
}
