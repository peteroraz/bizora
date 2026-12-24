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

/** Sent by api() when an action needs "Confirm it's you" (ADR-126); the confirm screen answers it. */
export const CONFIRM_EVENT = "bukzora:confirm-its-you";
export type ConfirmRequest = { action: string; resolve: (confirmed: boolean) => void; taken: boolean };

/** The action a 428 answer asks to confirm, or null when the answer is something else. */
export async function confirmAction(response: Pick<Response, "status" | "clone">) {
  if (response.status !== 428) return null;
  const body = (await response.clone().json().catch(() => null)) as { error?: { code?: unknown; fieldErrors?: { message?: unknown }[] } } | null;
  if (body?.error?.code !== "CONFIRM_ITS_YOU") return null;
  const action = body.error.fieldErrors?.[0]?.message;
  return typeof action === "string" && /^[a-z_]+$/.test(action) ? action : "other";
}

/**
 * Shows the confirm screen and waits for the person. False when they cancel, or when no screen is there to ask. The
 * screen loads just after the page, so a tap in the first moments waits up to 5 seconds for it.
 */
export function askToConfirm(action: string, waitMs = 5_000) {
  return new Promise<boolean>((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    const started = Date.now();
    const ask = () => {
      const detail: ConfirmRequest = { action, resolve, taken: false };
      window.dispatchEvent(new CustomEvent(CONFIRM_EVENT, { detail }));
      if (detail.taken) return;
      if (Date.now() - started >= waitMs) resolve(false);
      else window.setTimeout(ask, 200);
    };
    ask();
  });
}
