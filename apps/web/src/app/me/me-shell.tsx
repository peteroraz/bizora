"use client";

import { Button, Skeleton } from "@bizora/ui";
import { BookOpen, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { signOutEverywhere } from "../../lib/offline/sw-client";
import { type MeAccount, MeProvider } from "./me-context";

/**
 * The frame of the My Books screens (ADR-113): who is signed in, a switch to their shop when they have one, and
 * sign-out. It works with or without a business; staff and shop phones are refused by the API.
 */
export function MeShell({ children }: { children: ReactNode }) {
  const t = useTranslations("me");
  const router = useRouter();
  const [account, setAccount] = useState<MeAccount | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void (async () => {
      const [person, spaces] = await Promise.all([
        api("/api/v1/auth/account").catch(() => null),
        api("/api/v1/spaces").catch(() => null),
      ]);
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

  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
          <nav
            aria-label={t("switcher.label")}
            className="flex items-center gap-1"
          >
            <Link
              href="/me"
              aria-current="page"
              className="inline-flex h-10 items-center gap-2 rounded-control bg-secondary px-3 text-sm font-semibold"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />{" "}
              {t("switcher.books")}
            </Link>
            {account && account.workspaces.length > 0 ? (
              <Link
                href="/select-workspace"
                className="inline-flex h-10 items-center gap-2 rounded-control px-3 text-sm font-medium text-muted hover:bg-secondary"
              >
                <Store className="h-4 w-4" aria-hidden="true" />{" "}
                {t("switcher.shop")}
              </Link>
            ) : null}
          </nav>
          <Button size="sm" variant="ghost" onClick={() => void signOut()}>
            {t("signOut")}
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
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
      </main>
    </div>
  );
}
