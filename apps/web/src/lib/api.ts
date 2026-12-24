import { takeEarly } from "./early-requests";
import { isSignedOutError, REFRESH_PATH } from "./session-pass";
import { askToConfirm, confirmAction, isScreenLocked, LOCKED_EVENT } from "./screen-lock-event";
import { isShopMode } from "./shop-mode";

type Renewal = "renewed" | "signed-out" | "offline";

let pending: Promise<Renewal> | null = null;

async function postRefresh(): Promise<Renewal> {
  try {
    const response = await fetch(REFRESH_PATH, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return response.ok ? "renewed" : "signed-out";
  } catch {
    return "offline";
  }
}

/**
 * Renews the sign-in pass once for every request that found it expired. Tabs take turns through a browser lock,
 * so a second tab renews with the token the first one just received instead of the one it replaced.
 */
export function renewSession(): Promise<Renewal> {
  pending ??= (async () => {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    return locks ? ((await locks.request("bizora-session-renewal", postRefresh)) as Renewal) : postRefresh();
  })().finally(() => {
    pending = null;
  });
  return pending;
}

async function signedOut(response: Response) {
  if (response.status !== 401) return false;
  return isSignedOutError(await response.clone().json().catch(() => null));
}

let leaving = false;
let switching = 0;

/**
 * Choosing another shop or business ends this sign-in and starts a new one. Requests the old page still has in
 * flight then come back "signed out", and must not send the person to the sign-in page while the switch is moving
 * them to the new one. Call before asking to switch; call the returned function if the switch did not happen.
 */
export function beginSwitch() {
  switching += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    switching -= 1;
  };
}

function goToSignIn() {
  if (leaving || switching > 0) return;
  leaving = true;
  if (isShopMode()) {
    window.location.href = "/shop";
    return;
  }
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.href = `/login?reason=session&returnTo=${encodeURIComponent(here)}`;
}

/**
 * How long to wait for an answer before treating the network as gone (ADR-105). Reads that the phone has a saved copy
 * of get one from the service worker after a few seconds; work that can wait on the phone is then kept there.
 */
export const READ_WAIT_MS = 20_000;
export const WRITE_WAIT_MS = 45_000;
/** A sale or payment carries its own ID, so sending it again never records it twice: the phone keeps it sooner. */
export const SAFE_WRITE_WAIT_MS = 15_000;

async function send(path: string, init: RequestInit, waitMs?: number) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const stop = new AbortController();
  const own = init.signal;
  if (own) {
    if (own.aborted) stop.abort();
    else own.addEventListener("abort", () => stop.abort(), { once: true });
  }
  const write = Boolean(init.method && init.method.toUpperCase() !== "GET");
  const timer = setTimeout(() => stop.abort(), waitMs ?? (write ? WRITE_WAIT_MS : READ_WAIT_MS));
  try {
    return await fetch(path, { ...init, headers, credentials: "include", signal: stop.signal });
  } catch (error) {
    // Too slow: the same as no network, so callers keep the work on the phone (isNetworkFailure).
    if (stop.signal.aborted && !own?.aborted) throw new TypeError("The network took too long to answer.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Header the service worker puts on an answer it gave from the phone's saved copy (ADR-105). */
export const SAVED_AT_HEADER = "x-bukzora-saved-at";
export const ANSWER_EVENT = "bukzora:answer";
/** Asks the service worker for a fresh answer, skipping the phone's saved copy (ADR-115). */
export const FRESH_HEADERS = { "x-bukzora-fresh": "1" } as const;

/** Tells the screen whether this answer is fresh or a saved copy, for the "no network" note. */
function announce(response: Response) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(ANSWER_EVENT, { detail: { savedAt: response.headers.get(SAVED_AT_HEADER) } }));
}

/**
 * Calls the API. An expired pass is renewed and the request sent again, so nobody is signed out while working.
 * Only when renewal fails (signed out elsewhere, a week without use, device removed) does the page go to sign-in;
 * `background` calls such as sync never move the page, the next thing the person does will.
 */
export async function api(
  path: string,
  init: RequestInit = {},
  /** `waitMs`: a shorter wait for work that is safe to keep on the phone and send again (it carries its own ID). */
  options: { background?: boolean; waitMs?: number } = {},
) {
  // A plain GET the page's HTML already started (ADR-072). If it failed, ask as usual.
  const early = !init.method && !init.body && !init.headers ? takeEarly(path) : null;
  let response = (early ? await early.catch(() => null) : null) ?? (await send(path, init, options.waitMs));
  // An important action asks "Confirm it's you" first (ADR-126): the person confirms, and it is sent once more.
  if (response.status === 428 && typeof window !== "undefined") {
    const action = await confirmAction(response);
    if (action !== null && (await askToConfirm(action))) response = await send(path, init, options.waitMs);
  }
  if (!options.background) announce(response);
  // The sign-in is locked (ADR-125): the lock screen shows, and opening it sends the person back to their work.
  // Other refusals also answer 423 (a shop phone held for wrong PINs, opening hours), so the code decides.
  if (response.status === 423 && typeof window !== "undefined" && (await isScreenLocked(response))) window.dispatchEvent(new Event(LOCKED_EVENT));
  if (!response.ok && !options.background) rememberError(response);
  if (typeof window === "undefined" || path.startsWith(REFRESH_PATH) || !(await signedOut(response))) return response;
  const outcome = await renewSession();
  if (outcome === "renewed") {
    const retried = await send(path, init, options.waitMs);
    if (!(await signedOut(retried))) return retried;
  }
  if (outcome !== "offline" && !options.background) goToSignIn();
  return response;
}

const LAST_ERROR = "bizora.last-error";
/** A report sent this soon after an error carries its support code (ADR-086). */
const LAST_ERROR_MINUTES = 30;

/** Keeps the support code of the last error this person saw: the first 8 characters of the request id. */
export function rememberError(response: Pick<Response, "status" | "headers">) {
  if (typeof window === "undefined" || response.status === 401) return;
  const id = response.headers.get("x-correlation-id");
  if (!id || id.length < 8) return;
  try {
    sessionStorage.setItem(LAST_ERROR, JSON.stringify({ code: id.slice(0, 8).toLowerCase(), at: Date.now() }));
  } catch {
    // Private browsing or storage full: nothing to remember.
  }
}

/** The support code of an error in the last half hour, for a report to Bukzora support. */
export function lastErrorCode(now = Date.now()): string | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(LAST_ERROR) ?? "null") as { code?: unknown; at?: unknown } | null;
    if (!saved || typeof saved.code !== "string" || typeof saved.at !== "number") return null;
    return now - saved.at <= LAST_ERROR_MINUTES * 60_000 && /^[0-9a-f-]{8}$/.test(saved.code) ? saved.code : null;
  } catch {
    return null;
  }
}
