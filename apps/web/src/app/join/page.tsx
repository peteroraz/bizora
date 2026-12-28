"use client";

import { buttonVariants, Card, Skeleton } from "@bizora/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, useState } from "react";

type Invite = { kind: "book" | "group"; name: string; role: string; invitedBy: string | null; forEmail: boolean };

/**
 * An invite link to a group or a shared book (ADR-132): what it is for, then Join for someone signed in, or Sign in
 * and Create an account, which come back here. Accepting needs an account, because checking money needs one.
 */
function Join() {
  const t = useTranslations("join");
  const groupRoles = useTranslations("me.groups.roles");
  const bookRoles = useTranslations("me.roles");
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [invite, setInvite] = useState<Invite | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const here = `/join?token=${encodeURIComponent(token)}`;

  useEffect(() => {
    if (!token) {
      setProblem(t("noToken"));
      return;
    }
    void fetch("/api/v1/space-invites/peek", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (response.ok) setInvite(payload.data as Invite);
        else setProblem(payload?.error?.message ?? t("gone"));
      })
      .catch(() => setProblem(t("offline")));
    void fetch("/api/v1/auth/account", { credentials: "include" })
      .then((response) => setSignedIn(response.ok))
      .catch(() => setSignedIn(false));
  }, [token, t]);

  async function join() {
    setPending(true);
    setProblem(null);
    const response = await fetch("/api/v1/space-invites/accept", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setProblem(payload?.error?.message ?? t("failed"));
      return;
    }
    router.push(invite?.kind === "group" ? `/me/groups/${payload.data.spaceId}` : `/me/spaces/${payload.data.spaceId}`);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-4">
      <Card className="w-full space-y-4" data-testid="join">
        {invite ? (
          <>
            <h1 className="text-2xl font-semibold">{t(invite.kind === "group" ? "titleGroup" : "titleBook", { name: invite.name })}</h1>
            {(() => {
              const role = invite.kind === "group" ? groupRoles(invite.role) : bookRoles(invite.role);
              return <p>{invite.invitedBy ? t("byWithRole", { name: invite.invitedBy, role }) : t("withRole", { role })}</p>;
            })()}
            <p className="text-sm text-muted">{t(invite.kind === "group" ? "leadGroup" : "leadBook")}</p>
            {signedIn === null ? <Skeleton className="h-11 w-full" /> : null}
            {signedIn ? (
              <button type="button" onClick={() => void join()} disabled={pending} className={buttonVariants({ className: "w-full" })}>
                {pending ? t("pending") : t("join")}
              </button>
            ) : null}
            {signedIn === false ? (
              <div className="space-y-2">
                <Link href={`/login?returnTo=${encodeURIComponent(here)}`} className={buttonVariants({ className: "w-full" })}>
                  {t("signIn")}
                </Link>
                <Link href={`/register?start=${invite.kind === "group" ? "groups" : "books"}&returnTo=${encodeURIComponent(here)}`} className={buttonVariants({ variant: "outline", className: "w-full" })}>
                  {t("register")}
                </Link>
                <p className="text-sm text-muted">{t("needsAccount")}</p>
              </div>
            ) : null}
          </>
        ) : problem ? null : (
          <Skeleton className="h-40 w-full" />
        )}
        {problem ? (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        ) : null}
      </Card>
    </main>
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <Join />
    </Suspense>
  );
}
