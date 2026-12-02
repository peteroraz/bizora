import { timingSafeEqual } from "node:crypto";
import type { AppEnv } from "@bizora/config/env";

/** The header the web apps add to the requests they pass on to the API (ADR-082). Never sent by browsers. */
export const WEB_PROXY_HEADER = "x-bizora-web-proxy";

/**
 * The visitor's own address, for rate limits and logs (ADR-082).
 *
 * Each Google front end in front of a Cloud Run service adds the address it was called from to the end of
 * X-Forwarded-For; anything before that came from the caller and cannot be trusted. Reading from the end:
 * - called directly: [...anything the caller wrote, caller] → `hops` (1) back;
 * - through the web app, which passes the header on unchanged: [...anything, visitor, web server] → one further back.
 * Only requests that prove they came through the web app (a shared secret) are read one further back; otherwise
 * anyone could put an address of their choice there and dodge the limits.
 */
export function clientAddress(input: { forwardedFor: string | undefined; socket: string | undefined; trustProxy: boolean; hops: number; throughWeb: boolean }) {
  const socket = input.socket ?? "unknown";
  if (!input.trustProxy) return socket;
  const chain = (input.forwardedFor ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const back = input.hops + (input.throughWeb ? 1 : 0);
  const found = chain[chain.length - back];
  // A shorter chain than expected means the request did not come the way we think: use what we can trust most.
  return found && /^[0-9a-fA-F:.]{2,45}$/.test(found) ? found : (chain[chain.length - 1] ?? socket);
}

export function sameSecret(given: string | undefined, expected: string | undefined) {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Request = { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string }; ip?: string };

/**
 * Sets `request.ip` to the visitor's own address before anything reads it (rate limits, logs, audit), and removes
 * the web app's secret from the request so it is never logged.
 */
export function clientAddressMiddleware(env: Pick<AppEnv, "TRUST_PROXY" | "TRUST_PROXY_HOPS" | "WEB_PROXY_SECRET">) {
  return (request: Request, _response: unknown, next: () => void) => {
    const header = request.headers[WEB_PROXY_HEADER];
    const throughWeb = sameSecret(Array.isArray(header) ? header[0] : header, env.WEB_PROXY_SECRET);
    delete request.headers[WEB_PROXY_HEADER];
    const forwarded = request.headers["x-forwarded-for"];
    const address = clientAddress({
      forwardedFor: Array.isArray(forwarded) ? forwarded.join(",") : forwarded,
      socket: request.socket?.remoteAddress,
      trustProxy: env.TRUST_PROXY,
      hops: env.TRUST_PROXY_HOPS ?? 1,
      throughWeb,
    });
    // Express works `ip` out on each read; this request's own value replaces that.
    Object.defineProperty(request, "ip", { value: address, configurable: true, enumerable: true });
    Object.defineProperty(request, "throughWeb", { value: throughWeb, configurable: true, enumerable: false });
    next();
  };
}
