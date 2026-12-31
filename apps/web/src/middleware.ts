import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, newNonce } from "./lib/csp";
import { MOVED_HEADER, movedLink, movedTo } from "./lib/moved";
import { searchEnginesMayList } from "./lib/search-engines";
import { cookiePair, passNeedsRenewal, REFRESH_COOKIE, REFRESH_PATH, SESSION_COOKIE } from "./lib/session-pass";

const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:3001";
const RENEW_PATHS = /^\/(app(\/|$)|me(\/|$)|select-workspace$)/;
const WEB_PROXY_HEADER = "x-bizora-web-proxy";

/**
 * Every page: a fresh nonce and the content security policy (ADR-036).
 * App pages: opening or reloading after the 15-minute pass ran out renews it here, before the page asks the API who
 * is signed in, instead of sending a working person to the sign-in page (ADR-026).
 */
export async function middleware(request: NextRequest) {
  // Requests passed on to the API carry the web app's secret, so the API reads the visitor's address (ADR-082).
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next({ request: { headers: throughWeb(request.headers) } });
  // ADR-138: on the old address, shared links go to the new one. Permanent (ADR-139), so search engines move them too.
  const moved = movedTo(process.env.BUKZORA_MOVED_TO);
  const link = movedLink(request.nextUrl, moved);
  if (link) return NextResponse.redirect(link, 308);
  const setCookies = RENEW_PATHS.test(request.nextUrl.pathname) ? await renewPass(request) : [];
  // The page rendered for this request already sees the new pass; the browser keeps it for the next ones.
  for (const header of setCookies) {
    const pair = cookiePair(header);
    if (pair) request.cookies.set(pair[0], pair[1]);
  }
  const nonce = newNonce();
  const https = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")) === "https";
  const policy = contentSecurityPolicy(nonce, { https, development: process.env.NODE_ENV === "development" });
  const headers = new Headers(request.headers);
  // Next.js reads the nonce from this request header and puts it on its own scripts.
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  // The notice that this is the test copy (ADR-138): only ever set here, never taken from the browser.
  headers.delete(MOVED_HEADER);
  if (moved) headers.set(MOVED_HEADER, moved);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  // ADR-139: only the real address is listed; run.app copies and the old address after the move are not.
  if (!searchEnginesMayList(request.headers.get("host"), process.env.PUBLIC_WEB_ORIGIN, moved !== null)) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  for (const header of setCookies) response.headers.append("set-cookie", header);
  return response;
}

/**
 * Marks a request to the API as coming through the web app (ADR-082), with the visitor's forwarded address chain, so
 * the API can tell visitors apart. `base` is the headers to send; the incoming request's are used when absent.
 */
function throughWeb(incoming: Headers, base?: Record<string, string>) {
  const headers = new Headers(base ?? incoming);
  // Never from the browser: only the web app's own secret counts.
  headers.delete(WEB_PROXY_HEADER);
  const secret = process.env.WEB_PROXY_SECRET;
  if (secret) headers.set(WEB_PROXY_HEADER, secret);
  const forwarded = incoming.get("x-forwarded-for");
  if (base && forwarded) headers.set("x-forwarded-for", forwarded);
  return headers;
}

async function renewPass(request: NextRequest): Promise<string[]> {
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!refresh || !passNeedsRenewal(request.cookies.get(SESSION_COOKIE)?.value)) return [];
  try {
    const renewed = await fetch(`${apiOrigin}${REFRESH_PATH}`, {
      method: "POST",
      headers: throughWeb(request.headers, {
        "content-type": "application/json",
        cookie: request.headers.get("cookie") ?? "",
        "user-agent": request.headers.get("user-agent") ?? "",
      }),
      body: "{}",
      cache: "no-store",
    });
    return renewed.ok ? renewed.headers.getSetCookie() : [];
  } catch {
    // The API could not be reached; the page shows its own error or the sign-in page.
    return [];
  }
}

export const config = {
  matcher: [
    // ADR-082: calls passed on to the API.
    "/api/:path*",
    {
      // Pages only: not the API, Next.js files, or public files.
      source: "/((?!api/|_next/static|_next/image|health|ready|favicon.ico|icon.svg|sw.js|manifest.webmanifest|screens/|providers/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
