"use client";

import { Button, Skeleton } from "@bizora/ui";
import { BookOpen, CircleHelp, Store, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatWhen } from "@/i18n/format";
import { ANSWER_EVENT } from "../../lib/api";
import { startBooksSync } from "../../lib/offline/books-outbox";
import { startReceiptSync } from "../../lib/offline/books-receipts";
import { receiptIo, sendToBook } from "../../lib/offline/books-send";
import { api } from "../../lib/api";
import { signOutEverywhere, signOutPending, warmPages } from "../../lib/offline/sw-client";
import { ScreenLock } from "../../components/screen-lock";
import { isScreenLocked, SCREEN_LOCK_NOTE_SLOT } from "../../lib/screen-lock-event";
import { type MeAccount, MeProvider } from "./me-context";

/**
 * The frame of the My Books screens (ADR-113): who is signed in, a switch to their shop when they have one, and
 * sign-out. It works with or without a business; staff and shop phones are refused by the API.
 */
export function MeShell({ children }: { children: ReactNode }) {
  const t = useTranslations("me");
  const router = useRouter();
  const [account, setAccount] = useState<MeAccount | null>(null);
  const [hasGroup, setHasGroup] = useState(false);
  const [failed, setFailed] = useState(false);
  // Opened while the sign-in is locked (ADR-125): the lock screen alone, and opening it loads the page.
  const [lockedAtStart, setLockedAtStart] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const pathname = usePathname();
  const locale = useFormatLocale();
  const userId = account?.user.id ?? null;

  // Records kept with no network are sent when it is back (ADR-115).
  useEffect(() => (userId ? startBooksSync(userId, sendToBook) : undefined), [userId]);
  useEffect(() => (userId ? startReceiptSync(userId, receiptIo) : undefined), [userId]);
  // The screen is saved on the phone, so it opens next time with no network (ADR-105).
  useEffect(() => {
    if (!userId || signOutPending()) return;
    // With it, the screens a receipt goes through with no network (ADR-128): from the home, the screen that picks its
    // book; from a book, its new record screen.
    const pages = [pathname, ...(pathname === "/me" ? ["/me/share"] : []), ...(/^\/me\/spaces\/[0-9a-f-]{36}$/i.test(pathname) ? [`${pathname}/records/new`] : [])];
    const timer = window.setTimeout(() => warmPages(pages), 2_000);
    return () => window.clearTimeout(timer);
  }, [pathname, userId]);
  // Says when what is shown is the phone's saved copy.
  useEffect(() => {
    const onAnswer = (event: Event) => setSavedAt((event as CustomEvent<{ savedAt: string | null }>).detail?.savedAt ?? null);
    window.addEventListener(ANSWER_EVENT, onAnswer);
    return () => window.removeEventListener(ANSWER_EVENT, onAnswer);
  }, []);

  useEffect(() => {
    void (async () => {
      const [person, spaces] = await Promise.all([
        api("/api/v1/auth/account").catch(() => null),
        api("/api/v1/spaces").catch(() => null),
      ]);
      if ((person && (await isScreenLocked(person))) || (spaces && (await isScreenLocked(spaces)))) {
        setLockedAtStart(true);
        return;
      }
      if (!person?.ok || !spaces?.ok) {
        // Staff and shop phones have no My Books; everyone else here was signed out and is sent to sign in by api().
        if (person?.status === 403 || spaces?.status === 403)
          router.replace("/app");
        else setFailed(true);
        return;
      }
      const [{ data: who }, { data: mine }] = await Promise.all([
        person.json(),
        spaces.json(),
      ]);
      setHasGroup(Array.isArray(mine.items) && mine.items.some((item: { kind?: string }) => item.kind === "group"));
      setAccount({
        user: who.user,
        workspaces: who.workspaces ?? [],
        features: mine.features,
        myBooksPlan: mine.myBooksPlan,
      });
    })();
  }, [router]);

  async function signOut() {
    await signOutEverywhere();
    window.location.assign("/login");
  }

  if (lockedAtStart) return <ScreenLock gate settingsHref="/me/account" />;
  // My groups (ADR-131) shows once Cooperatives is on for the person, or they are in a group.
  const inGroups = pathname === "/me/groups" || pathname.startsWith("/me/groups/");
  const inBooks = !inGroups && pathname !== "/me/account" && pathname !== "/me/help";
  const showGroups = Boolean(account && (account.features.cooperatives || hasGroup)) || inGroups;
  const placeClass = (current: boolean) =>
    `inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-control px-3 text-sm ${current ? "bg-secondary font-semibold" : "font-medium text-muted hover:bg-secondary"}`;
  return (
    <div className="min-h-screen bg-bg print:bg-white">
      <header className="sticky top-0 z-30 border-b border-border bg-card print:hidden">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
          <nav
            aria-label={t("switcher.label")}
            className="flex items-center gap-1"
          >
            {/* The place the person is in shows its name; on a small phone the others are icons, so all fits one line. */}
            <Link href="/me" aria-current={inBooks ? "page" : undefined} title={t("switcher.books")} className={placeClass(inBooks)}>
              <BookOpen className="h-4 w-4" aria-hidden="true" /> <span className={inBooks ? undefined : "sr-only sm:not-sr-only"}>{t("switcher.books")}</span>
            </Link>
            {showGroups ? (
              <Link href="/me/groups" aria-current={inGroups ? "page" : undefined} title={t("switcher.groups")} className={placeClass(inGroups)} data-testid="me-groups-link">
                <Users className="h-4 w-4" aria-hidden="true" /> <span className={inGroups ? undefined : "sr-only sm:not-sr-only"}>{t("switcher.groups")}</span>
              </Link>
            ) : null}
            {account && account.workspaces.length > 0 ? (
              <Link
                href="/select-workspace"
                title={t("switcher.shop")}
                className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-control px-3 text-sm font-medium text-muted hover:bg-secondary"
              >
                {/* On a small phone the shop is an icon, so My books, Help, Account and Sign out fit on one line. */}
                <Store className="h-4 w-4" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{t("switcher.shop")}</span>
              </Link>
            ) : null}
          </nav>
          <div className="flex items-center gap-1">
            <Link
              href="/me/help"
              aria-current={pathname === "/me/help" ? "page" : undefined}
              className="inline-flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium text-muted hover:bg-secondary"
              data-testid="me-help-link"
            >
              <CircleHelp className="h-4 w-4" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{t("help.link")}</span>
            </Link>
            <Link
              href="/me/account"
              aria-current={pathname === "/me/account" ? "page" : undefined}
              className="inline-flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium text-muted hover:bg-secondary"
              data-testid="me-account-link"
            >
              <UserRound className="h-4 w-4" aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{t("account.link")}</span>
            </Link>
            <Button size="sm" variant="ghost" className="whitespace-nowrap" onClick={() => void signOut()}>
              {t("signOut")}
            </Button>
          </div>
        </div>
      </header>
      <ScreenLock userId={userId} settingsHref="/me/account" />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        {savedAt ? (
          <p className="rounded-card border border-warning bg-warning-bg px-4 py-3 text-sm text-warning" role="status" data-testid="saved-copy">
            {t("offline.savedCopy", { time: formatWhen(savedAt, locale, Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos") })}
          </p>
        ) : null}
        {account ? (
          <MeProvider value={account}>{children}</MeProvider>
        ) : failed ? (
          <p className="text-sm text-danger" role="alert">
            {t("book.failed")}
          </p>
        ) : (
          <div className="space-y-3" aria-label={t("loading")}>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}
        <div id={SCREEN_LOCK_NOTE_SLOT} className="empty:hidden" />
      </main>
    </div>
  );
}
