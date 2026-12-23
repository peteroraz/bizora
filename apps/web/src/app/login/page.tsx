"use client";

import { Card, FormField, Input, SafeForm, SubmitButton } from "@bizora/ui";
import { isStaffUsername } from "@bizora/contracts";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useTranslations } from "next-intl";
import { OauthButtons } from "../../components/oauth-buttons";
import { PublicFooter } from "../../components/public-footer";
import { safeReturnTo } from "../../lib/shop-mode";
import { PasswordWithConfirmation } from "../../components/password-fields";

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
                : null;
  const [error, setError] = useState<string | null>(reasonMessage);
  const [pending, setPending] = useState(false);
  // ADR-122: a staff link fills in the username (/login?u=ada@shop).
  const [identifier, setIdentifier] = useState(() => {
    const given = params.get("u")?.trim().toLowerCase() ?? "";
    return isStaffUsername(given) ? given : "";
  });
  // A temporary password was right: the person chooses their own before anything opens.
  const [temporary, setTemporary] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [mismatch, setMismatch] = useState<string | null>(null);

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

  async function chooseOwn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword !== confirmation) {
      setMismatch(t("firstPassword.mismatch"));
      return;
    }
    setMismatch(null);
    setPending(true);
    setError(null);
    const response = await fetch("/api/v1/auth/first-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ username: identifier.trim().toLowerCase(), temporaryPassword: temporary, newPassword }),
    });
    const payload = await response.json().catch(() => null);
    setPending(false);
    if (!response.ok) {
      setError(payload?.error?.message ?? t("failed"));
      return;
    }
    await enter(payload);
  }

  async function enter(payload: { data?: { needsOrganizationSetup?: boolean; needsWorkspaceSelection?: boolean; signupIntent?: string } }) {
    if (payload.data?.needsOrganizationSetup) {
      // A person who came for My Books or a group, with no business, goes there (ADR-113).
      const intent = payload.data?.signupIntent;
      router.push(intent === "my_books" || intent === "groups" ? "/me" : "/setup");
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
          <SafeForm className="space-y-4" pending={pending} onSubmit={chooseOwn} data-testid="first-password">
            <h1 className="text-2xl font-semibold">{t("firstPassword.title")}</h1>
            <p className="text-sm text-muted">{t("firstPassword.lead", { username: identifier.trim().toLowerCase() })}</p>
            <PasswordWithConfirmation
              passwordId="new-password"
              confirmId="confirm-password"
              password={newPassword}
              confirmation={confirmation}
              onPasswordChange={setNewPassword}
              onConfirmationChange={setConfirmation}
              mismatch={mismatch}
            />
            {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
            <SubmitButton pending={pending} pendingLabel={t("pending")} className="w-full">
              {t("firstPassword.submit")}
            </SubmitButton>
          </SafeForm>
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
              onChange={(event) => setIdentifier(event.target.value)}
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
