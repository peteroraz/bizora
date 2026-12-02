import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, newNonce } from "./lib/csp";

/** ADR-082: requests passed on to the API carry the admin app's secret, so the API reads the visitor's address. */
const WEB_PROXY_HEADER = "x-bizora-web-proxy";

export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    const headers = new Headers(request.headers);
    headers.delete(WEB_PROXY_HEADER);
    const secret = process.env.WEB_PROXY_SECRET;
    if (secret) headers.set(WEB_PROXY_HEADER, secret);
    return NextResponse.next({ request: { headers } });
  }
  const nonce = newNonce();
  const https = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "")) === "https";
  const policy = contentSecurityPolicy(nonce, { https, development: process.env.NODE_ENV === "development" });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: ["/api/:path*", { source: "/((?!api/|_next/static|_next/image|health|favicon.ico|robots.txt).*)" }],
};
