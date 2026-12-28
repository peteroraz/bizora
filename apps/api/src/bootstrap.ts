import { NestFactory } from "@nestjs/core";
import { meter, requestArea, runInMeterScope } from "./common/meter.js";
import cookieParser from "cookie-parser";
import { json, raw, urlencoded } from "express";
import type { AppEnv } from "@bizora/config/env";
import type { Logger } from "pino";
import { CAPTURE_VOICE_MAX_BYTES } from "@bizora/contracts";
import { AppModule } from "./app.module.js";
import { RECEIVED_AT } from "./modules/capture/capture.controller.js";
import { clientAddressMiddleware } from "./common/client-address.js";
import { correlationMiddleware } from "./common/correlation.js";
import { errorKeeper } from "./common/error-log.js";
import { ErrorEnvelopeFilter } from "./common/errors.js";
import type { AppDatabase } from "./db/database.js";

export const DEFAULT_BODY_LIMIT = "100kb";
export const CUSTOMER_IMPORT_PATH = "/api/v1/customers/import";
export const IMPORTS_PATH = "/api/v1/imports";
export const CUSTOMER_IMPORT_BODY_LIMIT = "1.5mb";
export const CAPTURES_PATH = "/api/v1/captures";
// Photos are shrunk on the phone; this allows a few pages or a 3-minute voice note in base64 (ADR-018).
export const CAPTURE_BODY_LIMIT = "24mb";
export const CAPTURE_VOICE_PATH = "/api/v1/captures/voice";
// A logo is at most 512 KB, sent as base64 (ADR-021).
export const LOGO_PATH = "/api/v1/organizations/current/logo";
export const LOGO_BODY_LIMIT = "800kb";
/** Admin › record a payment with its proof (ADR-087): up to 1 MB of file, sent as base64. */
export const BILLING_PAYMENT_PATH = /^\/api\/admin\/v1\/businesses\/[^/]+\/payments$/;
export const BILLING_PAYMENT_BODY_LIMIT = "1.5mb";
export const PRODUCT_PHOTO_PATH = /^\/api\/v1\/products\/[^/]+\/photos$/;
/** Online welcome photos and support screenshots: up to 600 KB each, shrunk on the phone (ADR-091). */
export const PICTURE_PATHS = ["/api/v1/online/home-photos", "/api/v1/support/reports", "/api/v1/me/support/reports"];
/** Room for a 600 KB picture in base64 (about 800 KB) and the rest of the request. */
export const PICTURE_BODY_LIMIT = "1mb";
export const CSP_REPORT_PATH = "/api/v1/telemetry/csp";
/** Evidence uploads (ADR-109): the file itself is the body, up to 10 MB; the service gives the plain-words refusal. */
export const EVIDENCE_UPLOAD_PATH = /^\/api\/v1\/spaces\/[^/]+\/evidence$/;
export const EVIDENCE_BODY_LIMIT = "10.5mb";
/** A spoken My Books record (ADR-116): up to a minute of sound, as base64. */
export const BOOK_VOICE_PATH = /^\/api\/v1\/books\/[^/]+\/voice$/;
export const BOOK_VOICE_BODY_LIMIT = "4.5mb";

export async function createApp(env: AppEnv, db: AppDatabase, logger: Logger) {
  const app = await NestFactory.create(AppModule.register({ env, db, logger }), {
    logger: ["error", "warn"],
    // Body parsing is configured below so that only the CSV import route accepts large bodies.
    bodyParser: false,
  });
  if (env.TRUST_PROXY) {
    app.getHttpAdapter().getInstance().set("trust proxy", env.TRUST_PROXY_HOPS ?? 1);
  }
  // The visitor's own address for rate limits and logs, also when they came through the web app (ADR-082).
  app.use(clientAddressMiddleware(env));
  app.use(CUSTOMER_IMPORT_PATH, json({ limit: CUSTOMER_IMPORT_BODY_LIMIT }));
  // Product and sales imports (up to 2,000 rows) get the same larger limit; every other route keeps the small one.
  app.use(IMPORTS_PATH, json({ limit: CUSTOMER_IMPORT_BODY_LIMIT }));
  // ADR-119: when a read arrived, before its body was read, so the upload can be timed.
  app.use(CAPTURES_PATH, (request: Record<symbol, unknown>, _response: unknown, next: () => void) => {
    request[RECEIVED_AT] = process.hrtime.bigint();
    next();
  });
  // A recording sent as it is (ADR-119); its type is checked by the capture service.
  app.use(CAPTURE_VOICE_PATH, raw({ type: (request) => String(request.headers["content-type"] ?? "").startsWith("audio/"), limit: CAPTURE_VOICE_MAX_BYTES }));
  app.use(CAPTURES_PATH, json({ limit: CAPTURE_BODY_LIMIT }));
  app.use(LOGO_PATH, json({ limit: LOGO_BODY_LIMIT }));
  // Product photos (ADR-033), online welcome photos and support screenshots are shrunk on the phone to under 600 KB
  // each (ADR-091). The services refuse anything larger in plain words; this only has to let such a picture through.
  app.use(PRODUCT_PHOTO_PATH, json({ limit: PICTURE_BODY_LIMIT }));
  for (const path of PICTURE_PATHS) app.use(path, json({ limit: PICTURE_BODY_LIMIT }));
  app.use(BILLING_PAYMENT_PATH, json({ limit: BILLING_PAYMENT_BODY_LIMIT }));
  app.use(EVIDENCE_UPLOAD_PATH, raw({ type: () => true, limit: EVIDENCE_BODY_LIMIT }));
  app.use(BOOK_VOICE_PATH, json({ limit: BOOK_VOICE_BODY_LIMIT }));
  // Browsers send content security policy reports with their own content types (ADR-036).
  app.use(CSP_REPORT_PATH, json({ limit: "16kb", type: ["application/csp-report", "application/reports+json", "application/json"] }));
  app.use(json({ limit: DEFAULT_BODY_LIMIT }));
  app.use(urlencoded({ extended: false, limit: DEFAULT_BODY_LIMIT }));
  app.use(cookieParser());
  // API answers are never framed or type-guessed by browsers (review, 19 Nov).
  app.use((_request: unknown, response: { setHeader(name: string, value: string): void }, next: () => void) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    // The API sends data, PDFs and pictures, never pages that run scripts (ADR-036).
    response.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    next();
  });
  // ADR-093: each request runs in a meter scope, after the body is read, so whatever it does is counted for its
  // business; the request itself is counted when its answer has gone.
  app.use((request: { path?: string; url?: string }, response: { statusCode: number; getHeader(name: string): unknown; on(event: "finish", listener: () => void): void }, next: () => void) =>
    runInMeterScope((scope) => {
      const started = process.hrtime.bigint();
      response.on("finish", () => {
        const serverMs = Number(process.hrtime.bigint() - started) / 1_000_000;
        const bytes = Number(response.getHeader("content-length") ?? 0) || 0;
        meter({ activity: "request", detail: requestArea(request.path ?? request.url ?? "", response.statusCode), serverMs, bytes, tenantId: scope.tenantId });
      });
      next();
    }),
  );
  app.use(correlationMiddleware);
  // Error answers are kept under their support code (ADR-086).
  app.useGlobalFilters(new ErrorEnvelopeFilter(logger, errorKeeper(db, logger)));
  // Admin routes are never shared with other sites (ADR-037); everything else is shared with the business app only.
  app.enableCors((request: { url?: string }, callback: (error: Error | null, options: { origin: string | false; credentials: boolean }) => void) => {
    const admin = (request.url ?? "").startsWith("/api/admin/");
    callback(null, { origin: admin ? false : env.WEB_ORIGIN, credentials: !admin });
  });
  return app;
}
