/**
 * Sent by api() when the API answers 423: the sign-in was locked (ADR-125), here or on another tab. Kept in its own
 * file so every screen's first script carries only this name, not the screen lock.
 */
export const LOCKED_EVENT = "bukzora:screen-locked";

/** Where the shells keep a place for the screen lock's set-up note: after the page's own content. */
export const SCREEN_LOCK_NOTE_SLOT = "screen-lock-note-slot";

/** True when a 423 answer is the screen lock, not another refusal that also answers 423. */
export async function isScreenLocked(response: Pick<Response, "status" | "clone">) {
  if (response.status !== 423) return false;
  const body = (await response.clone().json().catch(() => null)) as { error?: { code?: unknown } } | null;
  return body?.error?.code === "SCREEN_LOCKED";
}
