/**
 * Bukzora moved to its production address (ADR-138). On the old address (staging), BUKZORA_MOVED_TO holds the new
 * one: links people were given (the home page, online shops, receipts, statements, confirmation and invite links,
 * guides) go straight to the same page there; the app's own screens stay, as the test copy, with a notice saying so.
 * Unset everywhere else, so nothing changes.
 */
export const MOVED_HEADER = "x-bukzora-moved";

/** Screens that stay on the old address, as the test copy. */
const STAYS = new Set(["app", "me", "login", "register", "forgot-password", "reset-password", "verify-email", "setup", "select-workspace", "accept-terms", "design-preview", "api"]);

/** The new address, if it is set and well formed: https and a host, nothing else. */
export function movedTo(value: string | undefined): string | null {
  const origin = value?.trim().replace(/\/+$/, "");
  return origin && /^https:\/\/[a-z0-9.-]+$/i.test(origin) ? origin : null;
}

/** Where a shared link now lives, or null for a screen that stays (and for files). */
export function movedLink(url: { pathname: string; search: string }, origin: string | null): string | null {
  if (!origin) return null;
  const first = url.pathname.split("/")[1] ?? "";
  if (STAYS.has(first) || first.includes(".")) return null;
  return `${origin}${url.pathname}${url.search}`;
}
