"use client";

import { Card, FormField, Input, SafeForm, SubmitButton } from "@bizora/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useTranslations } from "next-intl";
import { OauthButtons } from "../../components/oauth-buttons";
import { PublicFooter } from "../../components/public-footer";
import { safePersonalReturn, safeReturnTo } from "../../lib/shop-mode";
import dynamic from "next/dynamic";

// ADR-122: the first-password step loads only for staff signing in with a temporary password.
const FirstPassword = dynamic(() => import("./first-password"), { ssr: false });
/** name@business-handle (ADR-122); written here so the sign-in page needs none of the shared contracts. */
const STAFF_USERNAME = /^[a-z0-9](?:[a-z0-9.]{0,28}[a-z0-9])?@[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,39}$/;

function LoginForm() {
  const t = useTranslations("login");
  const router = useRouter();
  const params = useSearchParams();
  const reason = params.get("reason");
  const reasonMessage =
    reason === "session"
      ? t("session")
      : reason === "link"
        ? t("link")
        : reason === "oauth"
          ? t("oauth")
          : reason === "invite"
            ? t("invite")
            : reason === "email"
              ? t("emailUnconfirmed")
              : reason === "suspended"
                ? t("suspended")
                : reason === "tries"
                  ? t("tooManyTries")
                  : null;
  const [error, setError] = useState<string | null>(reasonMessage);
  const [pending, setPending] = useState(false);
  // ADR-122: a staff link fills in the username (/login?u=ada@shop).
  const [identifier, setIdentifier] = useState(() => {
    const given = params.get("u")?.trim().toLowerCase() ?? "";
    return STAFF_USERNAME.test(given) ? given : "";
  });
  // A temporary password was right: the person chooses their own before anything opens.
  const [temporary, setTemporary] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    const response = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ email: identifier.trim(), password }),
    });
    const payload = await response.json();
    setPending(false);
    if (!response.ok) {
      if (payload.error?.code === "PASSWORD_CHANGE_REQUIRED") {
        setTemporary(password);
        return;
      }
      setError(payload.error?.message ?? t("failed"));
      return;
    }
    await enter(payload);
  }

  async function chooseOwn(newPassword: string): Promise<string | null> {
    const response = await fetch("/api/v1/auth/first-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username: identifier.trim().toLowerCase(), temporaryPassword: temporary, newPassword }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) return payload?.error?.message ?? t("failed");
    await enter(payload);
    return null;
  }

  async function enter(payload: { data?: { needsOrganizationSetup?: boolean; needsWorkspaceSelection?: boolean; signupIntent?: string } }) {
    if (payload.data?.needsOrganizationSetup) {
      // A person who came for My Books or a group, with no business, goes there (ADR-113).
      const intent = payload.data?.signupIntent;
      // Back to the invite or the screen they came from, if it was in My Books or a group (ADR-132).
      router.push(safePersonalReturn(params.get("returnTo")) ?? (intent === "groups" ? "/me/groups" : intent === "my_books" ? "/me" : "/setup"));
      return;
    }
    const personal = safePersonalReturn(params.get("returnTo"));
    if (personal) {
      router.push(personal);
      return;
    }
    if (payload.data?.needsWorkspaceSelection) {
      router.push("/select-workspace");
      return;
    }
    const me = await fetch("/api/v1/auth/me", { credentials: "include" }).then((result) => result.json());
    router.push(me.data?.onboardingCompleted === false ? "/app/onboarding" : (safeReturnTo(params.get("returnTo")) ?? "/app"));
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <Card className="w-full">
        {temporary !== null ? (
          <FirstPassword username={identifier.trim().toLowerCase()} onChosen={chooseOwn} />
        ) : (
        <>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <div className="mt-6">
          <OauthButtons returnTo="/app" />
        </div>
        <SafeForm className="mt-4 space-y-4" pending={pending} onSubmit={onSubmit}>
          <FormField id="email" label={t("email")} hint={t("emailHint")}>
            <Input
              id="email"
              name="email"
              type="text"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={identifier}
              // Emails and usernames are both lowercase, without spaces.
              onChange={(event) => setIdentifier(event.target.value.replace(/\s+/g, "").toLowerCase())}
              required
            />
          </FormField>
          <FormField id="password" label={t("password")}>
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </FormField>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <SubmitButton pending={pending} pendingLabel={t("pending")} className="w-full">
            {t("submit")}
          </SubmitButton>
        </SafeForm>
        <p className="mt-4 text-sm">
          <Link href="/forgot-password" className="font-medium text-primary">
            {t("forgot")}
          </Link>
        </p>
        <p className="mt-4 text-sm">
          <Link href="/shop" className="font-medium text-primary">
            {t("shopStaff")}
          </Link>
        </p>
        <p className="mt-4 text-sm">
          {t("new")}{" "}
          <Link href="/register" className="font-medium text-primary">
            {t("create")}
          </Link>
        </p>
        </>
        )}
      </Card>
      <PublicFooter />
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
