"use client";

import { SCREEN_LOCK, type ScreenLockStatus, type UnlockMethod } from "@bizora/contracts";
import { Button, Card, Input, Select } from "@bizora/ui";
import { Fingerprint, KeyRound, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useFormatLocale } from "@/i18n/format-locale";
import { formatWhen } from "@/i18n/format";
import { api } from "../lib/api";
import { deviceLabel, forgetPin, rememberPin, rememberStatus } from "../lib/screen-lock";
import { signOutEverywhere } from "../lib/offline/sw-client";
import { LOCK_CHANGED_EVENT, LOCK_NOW_EVENT } from "./screen-lock";

const MINUTES = [1, 2, 3, 5, 10, 15, 30];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";

type Pending = { run: (password?: string) => Promise<Response | null> } | null;

/**
 * Setting up the screen lock (ADR-125): fingerprint or face on this device, a Bukzora PIN, and, with no business, how
 * many minutes. Changing what opens the lock asks for the password unless the person signed in or opened the lock
 * a moment ago, so someone who finds an open phone can't set their own.
 */
export function ScreenLockSettings() {
  const t = useTranslations("screenLock.settings");
  const locale = useFormatLocale();
  const [status, setStatus] = useState<ScreenLockStatus | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [pendingDone, setPendingDone] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");

  const load = useCallback(async () => {
    const response = await api("/api/v1/auth/screen-lock").catch(() => null);
    if (!response?.ok) return setMessage({ tone: "bad", text: t("loadFailed") });
    const next = (await response.json()).data as ScreenLockStatus;
    setStatus(next);
    rememberStatus(next);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs a change; if the API wants proof it's them, asks for the password and runs it again with it. */
  async function withProof(run: (password?: string) => Promise<Response | null>, done: string, password?: string) {
    setBusy(true);
    setMessage(null);
    const response = await run(password);
    setBusy(false);
    if (!response) return setMessage({ tone: "bad", text: t("network") });
    const payload = await response.json().catch(() => null);
    if (response.ok) {
      setPending(null);
      setConfirmPassword("");
      if (payload?.data?.user) {
        setStatus(payload.data as ScreenLockStatus);
        rememberStatus(payload.data as ScreenLockStatus);
      } else await load();
      setMessage({ tone: "ok", text: done });
      window.dispatchEvent(new Event(LOCK_CHANGED_EVENT));
      return true;
    }
    if (payload?.error?.code === "CONFIRM_NEEDED") {
      setPending({ run });
      setPendingDone(done);
      if (password) setMessage({ tone: "bad", text: payload.error.message });
      return false;
    }
    setMessage({ tone: "bad", text: payload?.error?.message ?? t("failed") });
    return false;
  }

  async function addPasskey(password?: string) {
    const start = await api("/api/v1/auth/screen-lock/passkeys/options", { method: "POST", body: JSON.stringify(password ? { password } : {}) }).catch(() => null);
    if (!start?.ok) return start;
    try {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const response = await startRegistration({ optionsJSON: (await start.json()).data });
      return api("/api/v1/auth/screen-lock/passkeys", {
        method: "POST",
        body: JSON.stringify({ response, label: deviceLabel(navigator.userAgent) || t("thisDevice") }),
      }).catch(() => null);
    } catch {
      setMessage({ tone: "bad", text: t("passkeyCancelled") });
      return new Response(JSON.stringify({ error: { message: t("passkeyCancelled") } }), { status: 499 });
    }
  }

  async function savePin(event: FormEvent) {
    event.preventDefault();
    if (pin !== again) return setMessage({ tone: "bad", text: t("pinMismatch") });
    const chosen = pin;
    const ok = await withProof((password) => api("/api/v1/auth/screen-lock/pin", { method: "PUT", body: JSON.stringify(password ? { pin: chosen, password } : { pin: chosen }) }).catch(() => null), t("pinSaved"));
    if (ok && status) {
      await rememberPin(status.user.id, chosen);
      setPinOpen(false);
      setPin("");
      setAgain("");
    }
  }

  async function removePin() {
    const ok = await withProof((password) => api("/api/v1/auth/screen-lock/pin/remove", { method: "POST", body: JSON.stringify(password ? { password } : {}) }).catch(() => null), t("pinRemoved"));
    if (ok && status) forgetPin(status.user.id);
  }

  async function removePasskey(id: string) {
    await withProof((password) => api(`/api/v1/auth/screen-lock/passkeys/${id}/remove`, { method: "POST", body: JSON.stringify(password ? { password } : {}) }).catch(() => null), t("passkeyRemoved"));
  }

  async function minutes(value: number) {
    await withProof(() => api("/api/v1/auth/screen-lock/minutes", { method: "PUT", body: JSON.stringify({ minutes: value }) }).catch(() => null), t("minutesSaved"));
  }

  async function signInAgain() {
    await signOutEverywhere();
    window.location.assign(`/login?returnTo=${encodeURIComponent(`${window.location.pathname}${window.location.search}#screen-lock`)}`);
  }

  const supportsPasskey = typeof window !== "undefined" && "PublicKeyCredential" in window;
  // Shop phones lock to the staff list with the staff PIN instead.
  if (status && !status.applies) return null;
  return (
    <Card className="space-y-4" id="screen-lock" data-testid="screen-lock-settings">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Lock className="h-5 w-5" aria-hidden="true" /> {t("title")}
        </h2>
        {status ? (
          <p className="text-sm text-muted">
            {t("lead", { minutes: status.minutes })} {status.setBy === "business" ? t(`rule.${status.method}`) : null}
          </p>
        ) : null}
      </div>

      {status ? (
        <>
          <section className="space-y-2" aria-labelledby="lock-passkeys">
            <h3 id="lock-passkeys" className="flex items-center gap-2 font-medium">
              <Fingerprint className="h-4 w-4" aria-hidden="true" /> {t("passkeys")}
            </h3>
            {status.passkeys.length === 0 ? <p className="text-sm text-muted">{t("noPasskeys")}</p> : null}
            <ul className="divide-y divide-border">
              {status.passkeys.map((key) => (
                <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid="passkey-row">
                  <span className="min-w-0">
                    <span className="block font-medium">{key.label}</span>
                    <span className="block text-xs text-muted">
                      {key.lastUsedAt ? t("passkeyUsed", { when: formatWhen(key.lastUsedAt, locale, zone()) }) : t("passkeyAdded", { when: formatWhen(key.createdAt, locale, zone()) })}
                    </span>
                  </span>
                  <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void removePasskey(key.id)}>
                    {t("remove")}
                  </Button>
                </li>
              ))}
            </ul>
            {status.method !== "pin" ? (
              supportsPasskey ? (
                <Button type="button" variant="outline" disabled={busy} onClick={() => void withProof(addPasskey, t("passkeySaved"))} data-testid="add-passkey">
                  {t("addPasskey")}
                </Button>
              ) : (
                <p className="text-sm text-muted">{t("noPasskeySupport")}</p>
              )
            ) : null}
          </section>

          {status.method !== "passkey" || status.hasPin ? (
            <section className="space-y-2" aria-labelledby="lock-pin">
              <h3 id="lock-pin" className="flex items-center gap-2 font-medium">
                <KeyRound className="h-4 w-4" aria-hidden="true" /> {t("pin")}
              </h3>
              <p className="text-sm text-muted">{status.hasPin ? t("pinSet") : t("pinNotSet")}</p>
              {pinOpen ? (
                <form className="grid gap-2 sm:max-w-xs" onSubmit={(event) => void savePin(event)}>
                  <label className="text-sm font-medium" htmlFor="new-unlock-pin">
                    {t("pinNew")}
                  </label>
                  <Input id="new-unlock-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} data-testid="new-pin" />
                  <label className="text-sm font-medium" htmlFor="new-unlock-pin-again">
                    {t("pinAgain")}
                  </label>
                  <Input id="new-unlock-pin-again" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={again} onChange={(event) => setAgain(event.target.value.replace(/\D/g, ""))} data-testid="new-pin-again" />
                  <p className="text-xs text-muted">{t("pinRules")}</p>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy || pin.length < 4} data-testid="save-pin">
                      {t("pinSave")}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setPinOpen(false)}>
                      {t("cancel")}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {status.method !== "passkey" ? (
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setPinOpen(true)} data-testid="set-pin">
                      {status.hasPin ? t("pinChange") : t("pinSetUp")}
                    </Button>
                  ) : null}
                  {status.hasPin ? (
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => void removePin()}>
                      {t("remove")}
                    </Button>
                  ) : null}
                </div>
              )}
            </section>
          ) : null}

          {status.setBy === "person" ? (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              {t("minutes")}
              <Select value={String(status.minutes)} onChange={(event) => void minutes(Number(event.target.value))} disabled={busy} data-testid="lock-minutes">
                {MINUTES.map((value) => (
                  <option key={value} value={value}>
                    {t("minutesValue", { count: value })}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}

          {pending ? (
            status.hasPassword ? (
              <form
                className="space-y-2 rounded-card border border-border p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void withProof(pending.run, pendingDone, confirmPassword);
                }}
                data-testid="confirm-password"
              >
                <label htmlFor="lock-confirm-password" className="block text-sm font-medium">
                  {t("confirmPassword")}
                </label>
                <div className="flex gap-2">
                  <Input id="lock-confirm-password" type="password" autoComplete="current-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoFocus />
                  <Button type="submit" disabled={busy || confirmPassword.length === 0}>
                    {t("confirm")}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-2 rounded-card border border-border p-3 text-sm">
                <p>{t("confirmSignIn")}</p>
                <Button type="button" variant="outline" onClick={() => void signInAgain()}>
                  {t("signInAgain")}
                </Button>
              </div>
            )
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" onClick={() => window.dispatchEvent(new Event(LOCK_NOW_EVENT))} data-testid="lock-now">
              <Lock className="mr-2 h-4 w-4" aria-hidden="true" /> {t("lockNow")}
            </Button>
            <p className="text-xs text-muted">{t("passwordAlways")}</p>
          </div>
        </>
      ) : null}

      {message ? (
        <p className={`text-sm ${message.tone === "ok" ? "text-success" : "text-danger"}`} role={message.tone === "ok" ? "status" : "alert"} data-testid="screen-lock-message">
          {message.text}
        </p>
      ) : null}
    </Card>
  );
}

/** The business's rule (ADR-125), for the owner and administrators: minutes, and how everyone may open the lock. */
export function BusinessScreenLockRule() {
  const t = useTranslations("screenLock.business");
  const [rule, setRule] = useState<{ minutes: number; method: UnlockMethod } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const response = await api("/api/v1/organizations/current/screen-lock").catch(() => null);
      if (response?.ok) setRule((await response.json()).data);
    })();
  }, []);

  async function save(next: { minutes: number; method: UnlockMethod }) {
    setRule(next);
    setBusy(true);
    setSaved(null);
    const response = await api("/api/v1/organizations/current/screen-lock", { method: "PUT", body: JSON.stringify(next) }).catch(() => null);
    setBusy(false);
    setSaved(response?.ok ? t("saved") : t("failed"));
  }

  if (!rule) return null;
  return (
    <Card className="space-y-3" data-testid="business-screen-lock">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Lock className="h-5 w-5" aria-hidden="true" /> {t("title")}
        </h2>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        {t("minutes")}
        <Select value={String(rule.minutes)} disabled={busy} onChange={(event) => void save({ ...rule, minutes: Number(event.target.value) })} data-testid="business-lock-minutes">
          {MINUTES.filter((value) => value >= SCREEN_LOCK.minMinutes && value <= SCREEN_LOCK.maxMinutes).map((value) => (
            <option key={value} value={value}>
              {t("minutesValue", { count: value })}
            </option>
          ))}
        </Select>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("method")}</legend>
        {(["any", "passkey", "pin"] as const).map((method) => (
          <label key={method} className="flex items-start gap-2 text-sm">
            <input type="radio" name="unlock-method" className="mt-1" checked={rule.method === method} disabled={busy} onChange={() => void save({ ...rule, method })} data-testid={`unlock-method-${method}`} />
            <span>
              <span className="block font-medium">{t(`methods.${method}`)}</span>
              <span className="block text-muted">{t(`methodsHelp.${method}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted">{t("passwordAlways")}</p>
      {saved ? (
        <p className="text-sm text-muted" role="status" data-testid="business-lock-saved">
          {saved}
        </p>
      ) : null}
    </Card>
  );
}
