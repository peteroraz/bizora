/**
 * Talks to the service worker (public/sw.js), which keeps the screens people use with no network and what they last
 * showed (ADR-015, ADR-105). Saved copies are personal, so they are deleted whenever someone signs out, locks a shop
 * device, turns off Shop mode or switches business or shop.
 */
function post(message: unknown) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.controller?.postMessage(message);
}

/** Deletes the saved screens and answers. `locked`: a shop phone locked, so its screens open the PIN screen. */
export function purgeOfflinePages(options: { locked?: boolean } = {}) {
  post({ type: "purge-pages", locked: options.locked === true });
}

/** Set when signing out could not reach the server; the next screen that opens with a network finishes it. */
export const SIGN_OUT_PENDING = "bizora.sign-out-pending";
const SIGN_OUT_WAIT_MS = 8_000;

function remember(pending: boolean) {
  try {
    if (pending) window.localStorage.setItem(SIGN_OUT_PENDING, "1");
    else window.localStorage.removeItem(SIGN_OUT_PENDING);
  } catch {
    // Private browsing: nothing to remember.
  }
}

export function signOutPending() {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(SIGN_OUT_PENDING) === "1";
  } catch {
    return false;
  }
}

/** Asks the server to end the sign-in. True when it answered. */
export async function finishSignOut() {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), SIGN_OUT_WAIT_MS);
  try {
    await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include", signal: stop.signal });
    remember(false);
    return true;
  } catch {
    remember(true);
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Signs out and forgets the saved screens. Works with no network: the phone forgets at once, and the server is told
 * when the network is back (ADR-105). Never throws, so the screen always moves on.
 */
export async function signOutEverywhere(options: { locked?: boolean } = {}) {
  purgeOfflinePages(options);
  // Products, stock and customer names saved for offline use go; work waiting to sync stays (ADR-040).
  await import("./customers").then((module) => module.clearSavedLists()).catch(() => undefined);
  // The next person on this phone must not get this person's alerts (ADR-083). Before sign-out, while still allowed.
  await import("../push").then((module) => module.forgetAlerts()).catch(() => undefined);
  // The screen lock's last tap, lock and PIN check belong to this sign-in (ADR-125).
  await import("../screen-lock").then((module) => module.forgetAllLocks()).catch(() => undefined);
  remember(true);
  await finishSignOut();
}

/** Built files this screen loaded, so they are on the phone next time. */
function loadedFiles() {
  return (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(`${location.origin}/_next/static/`));
}

/** Saves the files this screen loaded, and these screens, so they open next time with no network. */
export function warmPages(pages: string[]) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || navigator.onLine === false) return;
  void navigator.serviceWorker.ready.then((registration) => {
    registration.active?.postMessage({ type: "warm", urls: loadedFiles(), pages });
  });
}

/** Saves the files this screen loaded, and the screen itself. */
export function warmOfflineCopy() {
  if (typeof location === "undefined") return;
  warmPages([location.pathname]);
}
