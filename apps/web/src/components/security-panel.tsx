"use client";

import { Badge, Button, Card } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatWhen } from "@/i18n/format";
import { deviceLabel } from "../lib/screen-lock";
import { OauthButtons } from "./oauth-buttons";
import { ChangePasswordForm } from "./change-password-form";
import { ScreenLockSettings } from "./screen-lock-settings";

type Security = {
  hasPassword: boolean;
  identities: { id: string; provider: string; email: string }[];
  sessions: { id: string; createdAt: string; lastUsedAt: string; userAgent: string | null; ip: string | null; current: boolean }[];
};

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";

/** Sign-in methods, the screen lock (ADR-125), the password, and where the person is signed in. */
export function SecurityPanel({ returnTo = "/app/settings?tab=security" }: { returnTo?: string }) {
  const t = useTranslations("security");
  const locale = useFormatLocale();
  const [security, setSecurity] = useState<Security | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    const response = await fetch("/api/v1/auth/security", { credentials: "include" });
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error?.message ?? t("loadFailed"));
      return;
    }
    setSecurity(payload.data);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function unlink(provider: string) {
    const response = await fetch(`/api/v1/auth/identities/${provider}/unlink`, { method: "POST", credentials: "include" });
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error?.message ?? t("unlinkFailed"));
      return;
    }
    const label = `${provider.charAt(0).toUpperCase()}${provider.slice(1)}`;
    setNotice(t("unlinked", { provider: label }));
    await refresh();
  }

  async function revokeOne(id: string) {
    const response = await fetch(`/api/v1/auth/sessions/${id}/revoke`, { method: "POST", credentials: "include" });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      setError(payload?.error?.message ?? t("logoutFailed"));
      return;
    }
    setNotice(t("loggedOutOne"));
    await refresh();
  }

  async function revokeOthers() {
    const response = await fetch("/api/v1/auth/sessions/revoke-others", { method: "POST", credentials: "include" });
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error?.message ?? t("logoutFailed"));
      return;
    }
    setNotice(t("loggedOut"));
    await refresh();
  }

  return (
    <div className="space-y-4">
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {notice ? <p className="text-sm text-muted">{notice}</p> : null}
      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">{t("methods")}</h2>
        <ul className="space-y-2 text-sm">
          <li>{t("passwordState", { state: security?.hasPassword ? t("set") : t("notSet") })}</li>
          {(security?.identities ?? [])
            .filter((identity) => identity.provider === "google")
            .map((identity) => (
              <li key={identity.id} className="flex flex-wrap items-center gap-2">
                <span>{t("google", { email: identity.email })}</span>
                <button type="button" className="font-medium text-primary" onClick={() => void unlink(identity.provider)}>
                  {t("unlink")}
                </button>
              </li>
            ))}
        </ul>
        <OauthButtons returnTo={returnTo} intent="link" />
      </Card>
      <ScreenLockSettings />
      {security ? <ChangePasswordForm hasPassword={security.hasPassword} /> : null}
      <Card className="space-y-3" data-testid="signed-in-list">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{t("devices")}</h2>
          <p className="text-sm text-muted">{t("devicesLead")}</p>
        </div>
        <ul className="divide-y divide-border">
          {(security?.sessions ?? []).map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="signed-in-row">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {deviceLabel(session.userAgent) || t("unknownBrowser")}
                  {session.current ? <Badge tone="success">{t("thisDevice")}</Badge> : null}
                </span>
                <span className="block text-xs text-muted">
                  {t("signedInAt", { when: formatWhen(session.createdAt, locale, zone()) })} · {t("lastUsed", { when: formatWhen(session.lastUsedAt, locale, zone()) })}
                </span>
              </span>
              {session.current ? null : (
                <Button type="button" variant="outline" size="sm" onClick={() => void revokeOne(session.id)} data-testid="sign-out-device">
                  {t("signOutDevice")}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {(security?.sessions ?? []).some((session) => !session.current) ? (
          <button type="button" className="rounded-control border border-border px-3 py-2 text-sm font-medium" onClick={() => void revokeOthers()}>
            {t("logoutOthers")}
          </button>
        ) : null}
      </Card>
    </div>
  );
}
