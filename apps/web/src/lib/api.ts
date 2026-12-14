import { takeEarly } from "./early-requests";
import { isSignedOutError, REFRESH_PATH } from "./session-pass";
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

function send(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(path, { ...init, headers, credentials: "include" });
}

/**
 * Calls the API. An expired pass is renewed and the request sent again, so nobody is signed out while working.
 * Only when renewal fails (signed out elsewhere, a week without use, device removed) does the page go to sign-in;
 * `background` calls such as sync never move the page, the next thing the person does will.
 */
export async function api(path: string, init: RequestInit = {}, options: { background?: boolean } = {}) {
  // A plain GET the page's HTML already started (ADR-072). If it failed, ask as usual.
  const early = !init.method && !init.body && !init.headers ? takeEarly(path) : null;
  const response = (early ? await early.catch(() => null) : null) ?? (await send(path, init));
  if (!response.ok && !options.background) rememberError(response);
  if (typeof window === "undefined" || path.startsWith(REFRESH_PATH) || !(await signedOut(response))) return response;
  const outcome = await renewSession();
  if (outcome === "renewed") {
    const retried = await send(path, init);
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
