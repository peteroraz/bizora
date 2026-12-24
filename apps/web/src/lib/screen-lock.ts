import type { ScreenLockStatus } from "@bizora/contracts";

/**
 * The Bukzora screen lock on the phone (ADR-125). The API keeps the lock per sign-in and refuses everything while it
 * is locked; these helpers keep the phone in step: when the person last tapped (shared by every tab), whether this
 * phone is locked, and what opens it with no network.
 */

/** Sent by api() when the API answers 423: the sign-in was locked, here or on another tab. */
export const LOCKED_EVENT = "bukzora:screen-locked";

const ACTIVE = (userId: string) => `bukzora.lock.active.${userId}`;
const LOCKED = (userId: string) => `bukzora.lock.locked.${userId}`;
const PIN = (userId: string) => `bukzora.lock.pin.${userId}`;
const STATUS = (userId: string) => `bukzora.lock.status.${userId}`;
const TRIES = (userId: string) => `bukzora.lock.offline-tries.${userId}`;
const LATER = (userId: string) => `bukzora.lock.set-up-later.${userId}`;

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private browsing or storage full: the API's lock still holds.
  }
}

export function markActive(userId: string, at = Date.now()) {
  write(ACTIVE(userId), String(at));
}

export function lastActive(userId: string) {
  const value = Number(read(ACTIVE(userId)));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function lockedHere(userId: string) {
  return read(LOCKED(userId)) === "1";
}

export function setLockedHere(userId: string, locked: boolean) {
  write(LOCKED(userId), locked ? "1" : null);
  if (!locked) write(TRIES(userId), null);
}

/** The key other tabs watch, to lock and open together. */
export function lockKey(userId: string) {
  return LOCKED(userId);
}

/** The last status the API gave, so the lock screen knows what opens it with no network. */
export function rememberStatus(status: ScreenLockStatus) {
  write(STATUS(status.user.id), JSON.stringify({ ...status, locked: false }));
}

export function savedStatus(userId: string): ScreenLockStatus | null {
  try {
    return JSON.parse(read(STATUS(userId)) ?? "null") as ScreenLockStatus | null;
  } catch {
    return null;
  }
}

/** "Later" on the set-up note hides it for a week. */
export function setUpLater(userId: string, until = Date.now() + 7 * 86_400_000) {
  write(LATER(userId), String(until));
}

export function setUpHidden(userId: string, now = Date.now()) {
  return Number(read(LATER(userId)) ?? 0) > now;
}

// --- Opening with no network ---

const ITERATIONS = 150_000;
const bytes = (value: Uint8Array) => btoa(String.fromCharCode(...value));
const unbytes = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return bytes(new Uint8Array(bits));
}

/**
 * Keeps a slow, salted check of the PIN on this phone, never the PIN, so the lock can open with no network. The API
 * checks the PIN itself whenever it can; this is only for when it can't.
 */
export async function rememberPin(userId: string, pin: string) {
  if (typeof crypto === "undefined" || !crypto.subtle) return;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  write(PIN(userId), JSON.stringify({ salt: bytes(salt), iterations: ITERATIONS, hash: await derive(pin, salt, ITERATIONS) }));
}

export function forgetPin(userId: string) {
  write(PIN(userId), null);
}

export function hasOfflinePin(userId: string) {
  return read(PIN(userId)) !== null;
}

/** True when the PIN matches the check kept on this phone. */
export async function pinMatchesOffline(userId: string, pin: string) {
  try {
    const saved = JSON.parse(read(PIN(userId)) ?? "null") as { salt: string; iterations: number; hash: string } | null;
    if (!saved || !crypto.subtle) return false;
    return (await derive(pin, unbytes(saved.salt), saved.iterations)) === saved.hash;
  } catch {
    return false;
  }
}

/** Wrong PINs with no network, counted on the phone: the API counts the rest. */
export function offlineTry(userId: string) {
  const tries = Number(read(TRIES(userId)) ?? 0) + 1;
  write(TRIES(userId), String(tries));
  return tries;
}

/** Forgets everything the lock kept on this phone, at sign-out. */
export function forgetLock(userId: string) {
  for (const key of [ACTIVE(userId), LOCKED(userId), PIN(userId), STATUS(userId), TRIES(userId)]) write(key, null);
}

/** Forgets the lock of everyone signed in on this phone, at sign-out. "Later" on the set-up note stays. */
export function forgetAllLocks() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter((key): key is string => Boolean(key));
    for (const key of keys) if (key.startsWith("bukzora.lock.") && !key.startsWith("bukzora.lock.set-up-later.")) localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

/** "Android phone, Chrome": what a fingerprint or face is on, so the person can tell their devices apart. */
export function deviceLabel(userAgent: string | null | undefined) {
  const agent = userAgent ?? "";
  const device = /iPad/.test(agent)
    ? "iPad"
    : /iPhone/.test(agent)
      ? "iPhone"
      : /Android/.test(agent)
        ? /Mobile/.test(agent)
          ? "Android phone"
          : "Android tablet"
        : /Windows/.test(agent)
          ? "Windows computer"
          : /Macintosh|Mac OS X/.test(agent)
            ? "Mac"
            : /CrOS/.test(agent)
              ? "Chromebook"
              : /Linux/.test(agent)
                ? "Linux computer"
                : "";
  const browser = /EdgA?\//.test(agent)
    ? "Edge"
    : /OPR\/|Opera/.test(agent)
      ? "Opera"
      : /SamsungBrowser/.test(agent)
        ? "Samsung Internet"
        : /Firefox|FxiOS/.test(agent)
          ? "Firefox"
          : /Chrome|CriOS/.test(agent)
            ? "Chrome"
            : /Safari/.test(agent)
              ? "Safari"
              : "";
  return [device, browser].filter(Boolean).join(", ");
}
