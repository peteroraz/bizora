"use client";

import { SafeForm, SubmitButton } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { PasswordWithConfirmation } from "../../components/password-fields";

/**
 * ADR-122: the first sign-in of staff with a username. The temporary password was right; they choose their own before
 * anything opens. Loaded only when needed, so the sign-in page stays light.
 */
export default function FirstPassword({ username, onChosen }: { username: string; onChosen: (newPassword: string) => Promise<string | null> }) {
  const t = useTranslations("login");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmation) {
      setMismatch(t("firstPassword.mismatch"));
      return;
    }
    setMismatch(null);
    setError(null);
    setPending(true);
    setError(await onChosen(password));
    setPending(false);
  }

  return (
    <SafeForm className="space-y-4" pending={pending} onSubmit={submit} data-testid="first-password">
      <h1 className="text-2xl font-semibold">{t("firstPassword.title")}</h1>
      <p className="break-words text-sm text-muted">{t("firstPassword.lead", { username })}</p>
      <PasswordWithConfirmation
        passwordId="new-password"
        confirmId="confirm-password"
        password={password}
        confirmation={confirmation}
        onPasswordChange={setPassword}
        onConfirmationChange={setConfirmation}
        mismatch={mismatch}
      />
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <SubmitButton pending={pending} pendingLabel={t("pending")} className="w-full">
        {t("firstPassword.submit")}
      </SubmitButton>
    </SafeForm>
  );
}
