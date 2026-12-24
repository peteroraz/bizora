"use client";

import type { ScreenLockStatus } from "@bizora/contracts";
import { Button, Input } from "@bizora/ui";
import { Fingerprint, Lock, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { signOutEverywhere } from "../lib/offline/sw-client";
import { CONFIRM_EVENT, type ConfirmRequest, SCREEN_LOCK_NOTE_SLOT } from "../lib/screen-lock-event";
import {
  forgetLock,
  hasOfflinePin,
  lastActive,
  LOCKED_EVENT,
  lockedHere,
  lockKey,
  markActive,
  offlineTry,
  pinMatchesOffline,
  rememberPin,
  rememberStatus,
  savedStatus,
  setLockedHere,
  setUpHidden,
  setUpLater,
} from "../lib/screen-lock";

/** Sent by "Lock now" anywhere in the app. */
export const LOCK_NOW_EVENT = "bukzora:lock-now";
/** Sent when what opens the lock changed (a PIN or fingerprint set up), so the lock and its note catch up. */
export const LOCK_CHANGED_EVENT = "bukzora:lock-changed";
const TRIES = 5;
const ACTIVITY = ["pointerdown", "keydown", "touchstart", "scroll", "wheel", "input"] as const;

type Way = "pin" | "password" | "passkey";

/**
 * The Bukzora screen lock (ADR-125), for sign-ins with an email, Google or a username. After the business's minutes
 * without a tap the screen is covered and the API refuses everything until it is opened with fingerprint or face, the
 * Bukzora PIN or the password. What was on the screen stays as it was underneath. Shop phones have their own lock.
 *
 * `gate`: the page was opened while the sign-in was locked, so there is nothing underneath; opening reloads it.
 */
export function ScreenLock({ userId: knownUser, settingsHref, gate = false }: { userId?: string | null; settingsHref: string; gate?: boolean }) {
  const [status, setStatus] = useState<ScreenLockStatus | null>(() => (knownUser ? savedStatus(knownUser) : null));
  const [locked, setLocked] = useState(gate);
  const missed = useRef(gate);
  const userId = status?.user.id ?? knownUser ?? null;
  // The set-up note waits until the person starts using the page, so it never holds up what they came to see.
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const start = () => setStarted(true);
    window.addEventListener("pointerdown", start, { once: true, passive: true });
    window.addEventListener("keydown", start, { once: true });
    return () => {
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
    };
  }, []);
  const applies = status ? status.applies : Boolean(knownUser);

  const load = useCallback(async () => {
    const response = await api("/api/v1/auth/screen-lock", {}, { background: true }).catch(() => null);
    if (!response?.ok) return null;
    const next = (await response.json()).data as ScreenLockStatus;
    setStatus(next);
    rememberStatus(next);
    if (next.locked) setLocked(true);
    // Locked on this phone with no network: tell the API now it can hear, so the lock holds there too.
    else if (lockedHere(next.user.id)) void api("/api/v1/auth/screen-lock/lock", { method: "POST", body: "{}" }, { background: true }).catch(() => undefined);
    return next;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const lockNow = useCallback(() => {
    if (!userId) return;
    // What opens it may have changed since the page opened (a fingerprint set up in Settings): use the newest copy.
    const newest = savedStatus(userId);
    if (newest) setStatus(newest);
    setLocked(true);
    setLockedHere(userId, true);
    void api("/api/v1/auth/screen-lock/lock", { method: "POST", body: "{}" }, { background: true }).catch(() => undefined);
  }, [userId]);

  // Counting time without a tap, shared by every tab of this sign-in.
  useEffect(() => {
    if (!userId || !status?.applies || locked) return;
    const began = new Date(status.signedInAt).getTime();
    const limit = status.minutes * 60_000;
    const seen = lastActive(userId);
    if (lockedHere(userId)) {
      setLocked(true);
      return;
    }
    if (seen === null || seen < began) markActive(userId);
    else if (Date.now() - seen > limit) {
      lockNow();
      return;
    }
    let marked = 0;
    const onActivity = () => {
      if (Date.now() - marked < 2_000) return;
      marked = Date.now();
      markActive(userId);
    };
    const check = () => {
      const last = lastActive(userId) ?? Date.now();
      if (Date.now() - last > limit) lockNow();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    ACTIVITY.forEach((name) => document.addEventListener(name, onActivity, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(check, 10_000);
    return () => {
      ACTIVITY.forEach((name) => document.removeEventListener(name, onActivity, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [userId, status, locked, lockNow]);

  // Locked by the API, by another tab, or by "Lock now".
  useEffect(() => {
    const onLocked = () => {
      missed.current = true;
      setLocked(true);
      if (userId) setLockedHere(userId, true);
    };
    const onStorage = (event: StorageEvent) => {
      if (userId && event.key === lockKey(userId)) setLocked(event.newValue === "1");
    };
    const onChanged = () => void load();
    window.addEventListener(LOCKED_EVENT, onLocked);
    window.addEventListener(LOCK_NOW_EVENT, lockNow);
    window.addEventListener(LOCK_CHANGED_EVENT, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(LOCKED_EVENT, onLocked);
      window.removeEventListener(LOCK_NOW_EVENT, lockNow);
      window.removeEventListener(LOCK_CHANGED_EVENT, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId, lockNow, load]);

  const opened = useCallback(() => {
    if (userId) {
      setLockedHere(userId, false);
      markActive(userId);
    }
    setLocked(false);
    // Something underneath was refused while locked, or there is nothing underneath: load the page again.
    if (missed.current) window.location.reload();
  }, [userId]);

  const noteSlot = typeof document === "undefined" ? null : document.getElementById(SCREEN_LOCK_NOTE_SLOT);
  if (!applies && !gate) return null;
  const note = started && !locked && status && userId && status.applies && status.passkeys.length === 0 && !status.hasPin && !setUpHidden(userId);
  return (
    <>
      {note && noteSlot ? createPortal(<SetUpNote status={status} settingsHref={settingsHref} onLater={() => (setUpLater(userId), setStatus({ ...status }))} />, noteSlot) : null}
      {locked ? <LockCover status={status} userId={userId} onOpened={opened} onRetryStatus={load} /> : <ConfirmHost userId={userId} />}
    </>
  );
}

function SetUpNote({ status, settingsHref, onLater }: { status: ScreenLockStatus; settingsHref: string; onLater: () => void }) {
  const t = useTranslations("screenLock.note");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-info bg-info-bg px-4 py-3 text-sm text-info print:hidden" role="note" data-testid="screen-lock-note">
      <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">{status.method === "passkey" ? t("passkeyRequired") : status.method === "pin" ? t("pinRequired") : t("text", { minutes: status.minutes })}</p>
      <Link href={`${settingsHref}#screen-lock`} className="font-medium underline underline-offset-2">
        {t("setUp")}
      </Link>
      <button type="button" onClick={onLater} className="inline-flex items-center gap-1 font-medium" aria-label={t("laterLabel")}>
        <X className="h-4 w-4" aria-hidden="true" /> {t("later")}
      </button>
    </div>
  );
}

/** "Confirm it's you" (ADR-126): the same screen, asked before an important action, with Cancel instead of Sign out. */
type Purpose = { action: string; onCancel: () => void } | null;

function LockCover({
  status,
  userId,
  onOpened,
  onRetryStatus,
  purpose = null,
}: {
  status: ScreenLockStatus | null;
  userId: string | null;
  onOpened: () => void;
  onRetryStatus: () => Promise<ScreenLockStatus | null>;
  purpose?: Purpose;
}) {
  const t = useTranslations("screenLock.cover");
  const tc = useTranslations("screenLock.confirm");
  const confirming = purpose !== null;
  const shopPhone = Boolean(status?.shopPhone);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<Way | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");

  // Everything else on the page is out of reach while the lock is shown: no taps, no keyboard, no screen reader.
  useEffect(() => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const others = Array.from(document.body.children).filter((child) => child !== element) as HTMLElement[];
    others.forEach((child) => child.setAttribute("inert", ""));
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    setHost(element);
    return () => {
      others.forEach((child) => child.removeAttribute("inert"));
      document.body.style.overflow = overflow;
      element.remove();
    };
  }, []);

  // Asks the API what opens the lock now; with no network, the copy kept on the phone is used.
  useEffect(() => {
    void onRetryStatus();
  }, [onRetryStatus]);

  // A shop phone is shared: there, only the staff PIN of whoever is signed in confirms it's them.
  const passkeyAllowed = !shopPhone && Boolean(status && status.passkeys.length > 0 && status.method !== "pin" && typeof window !== "undefined" && "PublicKeyCredential" in window);
  const pinAllowed = !shopPhone && Boolean(status && status.hasPin && status.method !== "passkey");
  const passwordAllowed = !shopPhone && Boolean(status?.hasPassword);
  const way: Way | null = mode ?? (pinAllowed ? "pin" : passwordAllowed && !passkeyAllowed ? "password" : null);

  /** "tries": 5 wrong tries ended the sign-in; "again": nothing here can open it; "plain": they chose to sign out. */
  async function signOut(reason: "tries" | "again" | "plain") {
    // On a shop phone the staff sign-in ended; the phone goes back to the staff list.
    if (shopPhone) return window.location.assign("/shop");
    if (userId) forgetLock(userId);
    await signOutEverywhere();
    const here = encodeURIComponent(`${window.location.pathname}${window.location.search}`);
    window.location.assign(reason === "plain" ? "/login" : `/login?reason=${reason === "tries" ? "tries" : "session"}&returnTo=${here}`);
  }

  /** Sends one try to the API. "offline" when there is no network to ask. */
  async function send(body: Record<string, unknown>): Promise<"open" | "offline" | "wrong"> {
    const response = await api("/api/v1/auth/screen-lock/unlock", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    if (!response) return "offline";
    if (response.ok) return "open";
    const payload = await response.json().catch(() => null);
    if (payload?.error?.code === "TOO_MANY_TRIES" || response.status === 401) {
      await signOut("tries");
      return "wrong";
    }
    setMessage(payload?.error?.message ?? t("failed"));
    return "wrong";
  }

  async function openWithPin(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4,6}$/.test(pin) || !userId) return setMessage(t("pinShape"));
    setBusy(true);
    setMessage(null);
    const result = await send({ way: "pin", pin });
    if (result === "open") {
      await rememberPin(userId, pin);
      onOpened();
    } else if (result === "offline" && confirming) setMessage(tc("needsNetwork"));
    else if (result === "offline") {
      // No network: the check kept on this phone decides, and wrong tries still count.
      if (!hasOfflinePin(userId)) setMessage(t("pinNeedsNetwork"));
      else if (await pinMatchesOffline(userId, pin)) onOpened();
      else {
        const tries = offlineTry(userId);
        if (tries >= TRIES) await signOut("tries");
        else setMessage(t("pinWrong", { left: TRIES - tries }));
      }
    }
    setPin("");
    setBusy(false);
  }

  async function confirmWithStaffPin(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4,6}$/.test(pin)) return setMessage(t("pinShape"));
    setBusy(true);
    setMessage(null);
    const result = await send({ way: "staff_pin", pin });
    if (result === "open") onOpened();
    else if (result === "offline") setMessage(tc("needsNetwork"));
    setPin("");
    setBusy(false);
  }

  async function openWithPassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    const result = await send({ way: "password", password });
    if (result === "open") onOpened();
    else if (result === "offline") setMessage(t("passwordNeedsNetwork"));
    setPassword("");
    setBusy(false);
  }

  async function openWithPasskey() {
    if (!status) return;
    setBusy(true);
    setMessage(null);
    try {
      const options = await api("/api/v1/auth/screen-lock/unlock/options", { method: "POST", body: "{}" }).catch(() => null);
      if (options?.ok) {
        const { startAuthentication } = await import("@simplewebauthn/browser");
        const response = await startAuthentication({ optionsJSON: (await options.json()).data });
        if ((await send({ way: "passkey", response })) === "open") onOpened();
      } else if (!options && confirming) {
        setMessage(tc("needsNetwork"));
      } else if (!options) {
        // No network: the phone itself checks the fingerprint or face, against a key only it holds.
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const answer = await navigator.credentials.get({
          publicKey: {
            challenge,
            rpId: window.location.hostname,
            userVerification: "required",
            timeout: 60_000,
            allowCredentials: status.passkeys.map((key) => ({ type: "public-key" as const, id: fromBase64Url(key.credentialId) })),
          },
        });
        if (answer) onOpened();
      } else {
        const payload = await options.json().catch(() => null);
        setMessage(payload?.error?.message ?? t("failed"));
      }
    } catch {
      setMessage(t("passkeyCancelled"));
    }
    setBusy(false);
  }

  if (!host) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="screen-lock-title" className="fixed inset-0 z-[200] overflow-y-auto bg-canvas" data-testid="screen-lock">
      <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center gap-5 px-5 py-10">
        <div className="space-y-2 text-center">
          <span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-secondary text-primary">
            <Lock className="h-7 w-7" aria-hidden="true" />
          </span>
          <h1 id="screen-lock-title" className="text-xl font-semibold">
            {confirming ? tc("title") : t("title")}
          </h1>
          <p className="text-sm text-muted" data-testid="screen-lock-lead">
            {purpose ? tc("lead", { what: tc.has(`actions.${purpose.action}`) ? tc(`actions.${purpose.action}`) : tc("actions.other") }) : status ? t("lead", { name: status.user.displayName }) : t("leadNoName")}
          </p>
        </div>

        {passkeyAllowed ? (
          <Button type="button" size="lg" className="w-full justify-center" disabled={busy} onClick={() => void openWithPasskey()} data-testid="unlock-passkey">
            <Fingerprint className="mr-2 h-5 w-5" aria-hidden="true" />
            {t("passkey")}
          </Button>
        ) : null}

        {shopPhone ? (
          <form className="space-y-2" onSubmit={(event) => void confirmWithStaffPin(event)}>
            <label htmlFor="confirm-staff-pin" className="block text-sm font-medium">
              {tc("staffPin")}
            </label>
            <div className="flex gap-2">
              <Input
                id="confirm-staff-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
                className="text-center text-lg tracking-[0.4em]"
                autoFocus
                data-testid="confirm-staff-pin"
              />
              <Button type="submit" disabled={busy || pin.length < 4}>
                {tc("confirm")}
              </Button>
            </div>
          </form>
        ) : null}

        {way === "pin" && pinAllowed ? (
          <form className="space-y-2" onSubmit={(event) => void openWithPin(event)}>
            <label htmlFor="unlock-pin" className="block text-sm font-medium">
              {t("pinLabel")}
            </label>
            <div className="flex gap-2">
              <Input
                id="unlock-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
                className="text-center text-lg tracking-[0.4em]"
                autoFocus={!passkeyAllowed}
                data-testid="unlock-pin"
              />
              <Button type="submit" disabled={busy || pin.length < 4}>
                {confirming ? tc("confirm") : t("open")}
              </Button>
            </div>
          </form>
        ) : null}

        {way === "password" && passwordAllowed ? (
          <form className="space-y-2" onSubmit={(event) => void openWithPassword(event)}>
            <label htmlFor="unlock-password" className="block text-sm font-medium">
              {t("passwordLabel")}
            </label>
            <div className="flex gap-2">
              <Input id="unlock-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus data-testid="unlock-password" />
              <Button type="submit" disabled={busy || password.length === 0}>
                {confirming ? tc("confirm") : t("open")}
              </Button>
            </div>
          </form>
        ) : null}

        {message ? (
          <p className="rounded-card border border-danger bg-danger-bg px-3 py-2 text-sm text-danger" role="alert" data-testid="unlock-message">
            {message}
          </p>
        ) : null}

        {status && !passkeyAllowed && !pinAllowed && !passwordAllowed ? <p className="text-sm text-muted">{t("signInAgainLead")}</p> : null}
        {status?.method === "passkey" && status.passkeys.length === 0 ? <p className="text-sm text-muted">{t("passkeyRequiredLead")}</p> : null}

        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
          {way !== "pin" && pinAllowed ? (
            <button type="button" className="font-medium text-primary" onClick={() => setMode("pin")}>
              {t("usePin")}
            </button>
          ) : null}
          {way !== "password" && passwordAllowed ? (
            <button type="button" className="font-medium text-primary" onClick={() => setMode("password")} data-testid="use-password">
              {t("usePassword")}
            </button>
          ) : null}
          {purpose ? (
            <button type="button" className="font-medium text-primary" onClick={purpose.onCancel} data-testid="confirm-cancel">
              {tc("cancel")}
            </button>
          ) : (
            <button type="button" className="font-medium text-primary" onClick={() => void signOut(status && !passkeyAllowed && !pinAllowed && !passwordAllowed ? "again" : "plain")} data-testid="lock-sign-out">
              {status && !passkeyAllowed && !pinAllowed && !passwordAllowed ? t("signInAgain") : t("signOut")}
            </button>
          )}
        </div>
        <p className="text-center text-xs text-muted">{confirming ? tc("footnote") : t("footnote")}</p>
      </div>
    </div>,
    host,
  );
}

function fromBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=")), (char) => char.charCodeAt(0));
}

/**
 * Answers "Confirm it's you" (ADR-126) wherever the app runs, shop phones included: api() asks, this shows the
 * screen, and the action is sent again once the person has confirmed.
 */
export function ConfirmHost({ userId: knownUser }: { userId?: string | null }) {
  const [asked, setAsked] = useState<{ action: string; waiting: ((confirmed: boolean) => void)[] } | null>(null);
  const [status, setStatus] = useState<ScreenLockStatus | null>(() => (knownUser ? savedStatus(knownUser) : null));

  const load = useCallback(async () => {
    const response = await api("/api/v1/auth/screen-lock", {}, { background: true }).catch(() => null);
    if (!response?.ok) return null;
    const next = (await response.json()).data as ScreenLockStatus;
    setStatus(next);
    if (!next.shopPhone) rememberStatus(next);
    return next;
  }, []);

  useEffect(() => {
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<ConfirmRequest>).detail;
      detail.taken = true;
      // Two actions asking at once share one confirmation.
      setAsked((current) => (current ? { ...current, waiting: [...current.waiting, detail.resolve] } : { action: detail.action, waiting: [detail.resolve] }));
    };
    window.addEventListener(CONFIRM_EVENT, onAsk);
    return () => window.removeEventListener(CONFIRM_EVENT, onAsk);
  }, []);

  const finish = useCallback(
    (confirmed: boolean) => {
      asked?.waiting.forEach((resolve) => resolve(confirmed));
      setAsked(null);
      if (confirmed && status && !status.shopPhone) markActive(status.user.id);
    },
    [asked, status],
  );

  if (!asked) return null;
  return <LockCover status={status} userId={status?.user.id ?? knownUser ?? null} onOpened={() => finish(true)} onRetryStatus={load} purpose={{ action: asked.action, onCancel: () => finish(false) }} />;
}
