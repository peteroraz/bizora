"use client";

import { useFormatLocale } from "@/i18n/format-locale";
import {
  ACCOUNT_NOTIFICATION_KINDS,
  accountNotificationHref,
  accountNotificationTextKey,
  planNoticeValues,
} from "@bizora/contracts";
import {
  Badge,
  buttonVariants,
  Card,
  EmptyState,
  PageHeader,
  Skeleton,
} from "@bizora/ui";
import { BookOpen, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";
import { PhoneAlerts } from "../../components/phone-alerts";
import { formatWhen } from "../../i18n/format";
import { api } from "../../lib/api";
import { SHARE_CACHE, SHARED_RECEIPT } from "../../lib/offline/share";
import { signOutPending, warmPages } from "../../lib/offline/sw-client";
import { useMe } from "./me-context";
import { PROOF_ACCEPT, PROOF_MAX_BYTES } from "./proof";
import { KeptReceipts } from "./kept-receipts";
import { PilotQuestion } from "./pilot-question";
import { useKeptReceipts, useWaiting } from "./waiting";

type BookItem = {
  id: string;
  name: string;
  status: string;
  currency: string;
  role: string;
  type: string;
  totalMeaning: string;
  createdAt: string;
};
type AccountNotification = {
  id: string;
  kind: string;
  spaceId: string | null;
  spaceName: string | null;
  actorName: string | null;
  data: Record<string, unknown> | null;
  read: boolean;
  createdAt: string;
};

const browserZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";

/** My Books home (ADR-113): the person's books, what is new for them, and phone alerts. */
function MeHome() {
  const t = useTranslations("me");
  const me = useMe();
  const offline = useTranslations("me.offline");
  const kept = useWaiting(me.user.id);
  const receipts = useKeptReceipts(me.user.id);
  const keptPending = (kept ?? []).filter((item) => item.status === "pending").length;
  const keptRefused = (kept ?? []).filter((item) => item.status === "rejected").length;
  const archived = useSearchParams().get("archived") === "1";
  const [books, setBooks] = useState<BookItem[] | null>(null);

  useEffect(() => {
    if (!me.features.my_books) return;
    setBooks(null);
    void api(`/api/v1/books${archived ? "?archived=1" : ""}`)
      .then(async (response) =>
        setBooks(response.ok ? (await response.json()).data.items : []),
      )
      .catch(() => setBooks([]));
  }, [archived, me.features.my_books]);

  // A receipt shared or picked with no network goes to a book's new record screen, then back to the book (ADR-128):
  // those screens are saved on the phone for the books someone can record in, the first few only.
  useEffect(() => {
    if (!books || archived || signOutPending()) return;
    const pages = books
      .filter((book) => book.role !== "viewer" && book.role !== "auditor")
      .slice(0, 5)
      .flatMap((book) => [`/me/spaces/${book.id}`, `/me/spaces/${book.id}/records/new`]);
    if (pages.length === 0) return;
    const timer = window.setTimeout(() => warmPages(pages), 4_000);
    return () => window.clearTimeout(timer);
  }, [books, archived]);

  if (!me.features.my_books) {
    return (
      <>
        <EmptyState
          title={t("off.title")}
          description={t("off.body")}
          action={
            me.workspaces.length > 0 ? (
              <Link
                href="/select-workspace"
                className={buttonVariants({ variant: "secondary" })}
              >
                {t("off.shop")}
              </Link>
            ) : (
              <Link
                href="/setup"
                className={buttonVariants({ variant: "secondary" })}
              >
                {t("off.addBusiness")}
              </Link>
            )
          }
        />
        <Updates />
      </>
    );
  }

  const owned = (books ?? []).filter((book) => book.role === "owner").length;
  return (
    <>
      <PageHeader
        title={archived ? t("home.archived") : t("title")}
        description={archived ? undefined : t("home.lead")}
        actions={
          archived ? null : (
            <div className="grid gap-2 sm:flex sm:flex-wrap">
              {books && books.length > 0 ? <UploadToBook /> : null}
              <Link href="/me/books/new" className={`${buttonVariants()} w-full justify-center sm:w-auto`}>
                {t("home.newBook")}
              </Link>
            </div>
          )
        }
      />
      {archived ? null : <PilotQuestion />}
      {keptPending > 0 ? (
        <p className="text-sm text-muted" role="status" data-testid="me-waiting">
          {offline("waitingAll", { count: keptPending })}
        </p>
      ) : null}
      {keptRefused > 0 ? (
        <p className="text-sm text-danger" role="alert">
          {offline("refusedAll", { count: keptRefused })}
        </p>
      ) : null}
      {!archived && receipts && receipts.length > 0 ? <KeptReceipts items={receipts} showBook /> : null}
      {books === null ? <Skeleton className="h-24 w-full" /> : null}
      {books && books.length === 0 ? (
        archived ? (
          <p className="text-sm text-muted">{t("home.archivedEmpty")}</p>
        ) : (
          <EmptyState
            title={t("home.emptyTitle")}
            description={t("home.emptyBody")}
            action={
              <Link href="/me/books/new" className={buttonVariants()}>
                {t("home.newBook")}
              </Link>
            }
          />
        )
      ) : null}
      {books && books.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="my-books">
          {books.map((book) => (
            <li key={book.id}>
              <Link
                href={`/me/spaces/${book.id}`}
                className="block h-full rounded-card border border-border bg-card p-4 hover:bg-sidebar"
              >
                <span className="flex items-start gap-3">
                  <BookOpen
                    className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 space-y-1">
                    <span className="block truncate font-semibold">
                      {book.name}
                    </span>
                    <span className="block text-sm text-muted">
                      {t(`types.${book.type}`)} · {book.currency}
                    </span>
                    {book.role !== "owner" ? (
                      <Badge>{t("home.shared")}</Badge>
                    ) : null}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {!archived && books ? (
        <p className="text-xs text-muted">
          {t("home.plan", { count: owned, limit: me.myBooksPlan.limits.books })}
        </p>
      ) : null}
      <p className="text-sm">
        <Link
          href={archived ? "/me" : "/me?archived=1"}
          className="font-medium text-primary"
        >
          {archived ? t("home.active") : t("home.archived")}
        </Link>
      </p>
      {archived ? null : <Updates />}
    </>
  );
}

/** What is new for this person: someone joined their book, or answered a payment check (ADR-112). */
function Updates() {
  const t = useTranslations("me");
  const kinds = useTranslations("notifications");
  const locale = useFormatLocale();
  const [items, setItems] = useState<AccountNotification[] | null>(null);

  useEffect(() => {
    void (async () => {
      const response = await api("/api/v1/me/notifications").catch(() => null);
      if (!response?.ok) {
        setItems([]);
        return;
      }
      const data = (await response.json()).data;
      setItems(data.items);
      if (data.unread > 0)
        await api("/api/v1/me/notifications/read", {
          method: "POST",
          body: "{}",
        }).catch(() => null);
    })();
  }, []);

  return (
    <section className="space-y-3" aria-labelledby="me-updates">
      <h2 id="me-updates" className="text-lg font-semibold">
        {t("notifications.title")}
      </h2>
      <PhoneAlerts base="/api/v1/me/push" />
      {items && items.length === 0 ? (
        <p className="text-sm text-muted">{t("notifications.empty")}</p>
      ) : null}
      {items && items.length > 0 ? (
        <Card className="p-0">
          <ul className="divide-y divide-border" data-testid="me-notifications">
            {items.map((item) => {
              const text = (
                ACCOUNT_NOTIFICATION_KINDS as readonly string[]
              ).includes(item.kind)
                ? kinds(
                    `kind.${accountNotificationTextKey(item as Parameters<typeof accountNotificationTextKey>[0])}`,
                    {
                      name: item.actorName ?? kinds("someone"),
                      // A support reply (ADR-130): its case number and the start of the reply.
                      number: typeof item.data?.number === "string" ? item.data.number : "",
                      summary: typeof item.data?.summary === "string" ? item.data.summary : "",
                      ...planNoticeValues(item.data),
                    },
                  )
                : item.kind;
              return (
                <li key={item.id}>
                  <Link
                    href={accountNotificationHref(
                      item as Parameters<typeof accountNotificationHref>[0],
                    )}
                    className="flex items-start justify-between gap-3 px-4 py-3"
                  >
                    <span className="min-w-0">
                      <span
                        className={
                          item.read
                            ? "block text-sm"
                            : "block text-sm font-semibold"
                        }
                      >
                        {text}
                      </span>
                      {item.spaceName ? (
                        <span className="block truncate text-xs text-muted">
                          {item.spaceName}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-xs text-muted">
                      {formatWhen(item.createdAt, locale, browserZone())}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}

export default function MePage() {
  return (
    <Suspense>
      <MeHome />
    </Suspense>
  );
}

/**
 * Upload a receipt or invoice from the home screen, then choose its book (ADR-118). The file waits on the phone
 * where a receipt shared from another app waits, and the same page asks which book it is for.
 */
function UploadToBook() {
  const t = useTranslations("me.proof");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function keepFor(file: File) {
    setError(null);
    if (file.size > PROOF_MAX_BYTES) {
      setError(t("tooBig", { name: file.name }));
      return;
    }
    try {
      const cache = await caches.open(SHARE_CACHE);
      await cache.put(SHARED_RECEIPT, new Response(file, { headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name.slice(0, 200)) } }));
      router.push("/me/share");
    } catch {
      setError(t("failed"));
    }
  }
  return (
    <div className="space-y-1">
      <label className={`relative ${buttonVariants({ variant: "secondary" })} w-full cursor-pointer justify-center sm:w-auto`}>
        <Upload className="h-4 w-4" aria-hidden="true" /> {t("uploadHome")}
        <input
          type="file"
          accept={PROOF_ACCEPT}
          className="sr-only"
          aria-label={t("uploadHome")}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void keepFor(file);
          }}
        />
      </label>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
