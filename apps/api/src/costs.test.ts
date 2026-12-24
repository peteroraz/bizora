import "reflect-metadata";
import { PGlite } from "@electric-sql/pglite";
import type { AppEnv } from "@bizora/config/env";
import type { INestApplication } from "@nestjs/common";
import { drizzle } from "drizzle-orm/pglite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./bootstrap.js";
import { requestArea } from "./common/meter.js";
import { schema } from "./db/schema.js";
import { loadMigrationSql } from "./db/sql.js";
import { createLogger } from "./logging.js";
import { decimalToMicros } from "./modules/costs/cost-job.service.js";
import { costDay, costNanos, dollarsToPico, ratesPerUnit } from "./modules/costs/cost-math.js";
import { bucketsEnding, periodOf } from "./modules/costs/cost-report.service.js";
import { FixedGoogleBill, GOOGLE_BILL_SOURCE } from "./modules/costs/google-bill.js";
import { MeterService, NO_TENANT } from "./modules/costs/meter.service.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, product, shop, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const CRON = "cron-secret-for-tests-0123456789-abcdef";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("ADR-093: pricing what is measured", () => {
  it("turns prices into whole picodollars per unit, with no floating point", () => {
    expect(dollarsToPico("1.50")).toBe(1_500_000_000_000n);
    expect(dollarsToPico("0.000024")).toBe(24_000_000n);
    const rates = ratesPerUnit({ "ai.input": "1.50", "ai.output": "7.50", "server.cpu": "0.000024", "server.memory": "0.0000025", request: "0.40", egress: "0.12", email: "0.0004", storage: "0.17" });
    expect(rates["ai.input"]).toBe(1_500_000n);
    expect(rates.egress).toBe(120n);
    // One AI read of 6,000 tokens sent and 3,000 back: 6000 × $1.50/M + 3000 × $7.50/M = $0.0315.
    expect(costNanos({ activity: "ai_read", detail: "products", count: 1n, tokensIn: 6000n, tokensOut: 3000n, serverMs: 0n, bytes: 0n }, rates, "2027-02-01")).toBe(31_500_000n);
    // 1,000 requests, 200 seconds of server time, 50 MB back: $0.0004 + $0.0048 + $0.00025 + $0.006.
    expect(costNanos({ activity: "request", detail: "sales", count: 1000n, tokensIn: 0n, tokensOut: 0n, serverMs: 200_000n, bytes: 50_000_000n }, rates, "2027-02-01")).toBe(11_450_000n);
    // 1 GB kept for a day of a 30-day month: $0.17 / 30.
    expect(costNanos({ activity: "storage", detail: "database", count: 1n, tokensIn: 0n, tokensOut: 0n, serverMs: 0n, bytes: 1_000_000_000n }, rates, "2026-11-10")).toBe(5_666_666n);
    expect(costNanos({ activity: "pdf", detail: "receipt", count: 9n, tokensIn: 0n, tokensOut: 0n, serverMs: 0n, bytes: 0n }, rates, "2026-11-10")).toBe(0n);
  });

  it("reads Google's amounts exactly", () => {
    expect(decimalToMicros("12.3456789")).toBe(12_345_679n);
    expect(decimalToMicros("-0.5")).toBe(-500_000n);
    expect(decimalToMicros("0")).toBe(0n);
    expect(decimalToMicros("nonsense")).toBe(0n);
  });

  it("names days, Monday-to-Sunday weeks, months and years, and the ones before", () => {
    expect(periodOf("week", "2026-12-06")).toEqual({ start: "2026-11-30", end: "2026-12-06" });
    expect(periodOf("month", "2026-02-14")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(periodOf("year", "2026-07-01")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(bucketsEnding("month", "2026-12-07").map((bucket) => bucket.start)).toEqual([
      "2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01",
    ]);
    expect(bucketsEnding("day", "2026-12-07")).toHaveLength(30);
    expect(costDay(new Date("2026-12-06T23:30:00Z"))).toBe("2026-12-07");
  });

  it("counts requests by screen, never by anything a visitor typed", () => {
    expect(requestArea("/api/v1/sales/123/collect", 200)).toBe("sales");
    expect(requestArea("/api/v1/public/storefronts/mama/items", 200)).toBe("storefront");
    expect(requestArea("/api/admin/v1/costs", 200)).toBe("admin");
    expect(requestArea("/api/v1/wp-admin", 404)).toBe("not_found");
    expect(requestArea("/health", 200)).toBe("other");
  });
});

describe("ADR-093: what each business uses, Google's bill, and the costs pages", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let helper = "";
  let ada: Shop;
  let bayo: Shop;
  let adaProduct = "";
  const today = costDay(new Date());
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const usage = async (tenantId: string) =>
    (
      await client.query<{ activity: string; detail: string; count: string; tokens_in: string; tokens_out: string; server_ms: string; bytes: string; cost_nanos: string }>(
        "SELECT activity, detail, count::text, tokens_in::text, tokens_out::text, server_ms::text, bytes::text, cost_nanos::text FROM cost_usage_daily WHERE tenant_id = $1 ORDER BY activity, detail",
        [tenantId],
      )
    ).rows;

  beforeAll(async () => {
    google = await fakeGoogle();
    const env: AppEnv = {
      NODE_ENV: "test",
      API_PORT: 3001,
      LOG_LEVEL: "error",
      DATABASE_URL: "postgres://bizora:bizora@localhost:5432/bizora_test",
      JWT_SECRET: "test-secret-must-be-at-least-32-chars",
      JWT_ACCESS_TTL: "1h",
      JWT_REFRESH_TTL: "7d",
      WEB_ORIGIN: "http://localhost:3000",
      COOKIE_SECURE: false,
      COOKIE_SAMESITE: "lax",
      THROTTLE_TTL_MS: 60_000,
      THROTTLE_AUTH_LIMIT: 500,
      INVITE_TOKEN_EXPOSE: true,
      TRUST_PROXY: false,
      DEFAULT_PLAN_CODE: "free",
      EMAIL_PROVIDER: "console",
      AI_PROVIDER: "fake",
      GOOGLE_OAUTH_CLIENT_ID: "google-test-client",
      GOOGLE_OAUTH_CLIENT_SECRET: "google-test-secret",
      GOOGLE_OAUTH_ISSUER: google.issuer,
      ADMIN_WEB_ORIGIN: ADMIN,
      ADMIN_BOOTSTRAP_EMAILS: "boss@bizora.test",
      CRON_SECRET: CRON,
    };
    client = new PGlite();
    for (const migration of await loadMigrationSql()) await client.exec(migration.sql);
    app = await createApp(env, drizzle(client, { schema }), createLogger("error"));
    await app.init();
    http = app.getHttpServer();
    // ADR-094: AI is priced at Gemini 3.1 Flash-Lite from the day the move is deployed; Flash's 2027 rise is gone.
    const ai = await client.query<{ key: string; day: string; usd: string }>(`SELECT key, effective_from::text AS day, usd::text AS usd FROM cost_rates WHERE key LIKE 'ai.%' ORDER BY effective_from, key`);
    expect(ai.rows.map((row) => [row.key, row.day, Number(row.usd)])).toEqual([
      ["ai.input", "2026-01-01", 0.75],
      ["ai.output", "2026-01-01", 3.75],
      // ADR-120: sound has its own price, for AI credits.
      ["ai.audio", today, 0.5],
      ["ai.input", today, 0.25],
      ["ai.output", today, 1.5],
    ]);
    // Prices from today that make the sums easy to check.
    await client.query(
      `INSERT INTO cost_rates (key, effective_from, usd) VALUES ('ai.input', $1, 1), ('ai.output', $1, 2), ('server.cpu', $1, 0), ('server.memory', $1, 0), ('request', $1, 1000), ('egress', $1, 0), ('email', $1, 0.01), ('storage', $1, 30)
       ON CONFLICT (key, effective_from) DO UPDATE SET usd = EXCLUDED.usd`,
      [today],
    );
    ada = await shop(http, "owner@ada.test", "Ada Fabrics");
    bayo = await shop(http, "owner@bayo.test", "Bayo Electronics");
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    for (const [email, roles] of [["money@bizora.test", ["finance"]], ["helper@bizora.test", ["support"]]] as const) {
      await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email, name: email.split("@")[0], roles }).expect(201);
    }
    money = await google.signIn(http, "money@bizora.test", "g-money");
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("counts each business's requests by screen, its AI reads with their tokens, and its emails", async () => {
    adaProduct = await product(http, ada.token, "Ankara 6 yards", "1500000", "10", "piece");
    await request(http).get("/api/v1/products").set(auth(ada.token)).expect(200);
    await request(http).post("/api/v1/captures").set(auth(ada.token)).send({ target: "products", files: [{ mimeType: "image/png", data: PNG }] }).expect(200);
    await request(http).post("/api/v1/invitations").set(auth(ada.token)).send({ email: "sade@ada.test", role: "SALES" }).expect(201);
    await request(http).get("/api/v1/products").set(auth(bayo.token)).expect(200);
    await app.get(MeterService).flush();

    const mine = await usage(ada.tenantId);
    const read = mine.find((row) => row.activity === "ai_read");
    // The fake model reports 6,000 tokens sent and 3,000 back: 6000 × $1/M + 3000 × $2/M = $0.012.
    expect(read).toMatchObject({ detail: "products", count: "1", tokens_in: "6000", tokens_out: "3000", cost_nanos: "12000000" });
    const products = mine.find((row) => row.activity === "request" && row.detail === "products");
    expect(Number(products?.count)).toBeGreaterThanOrEqual(2);
    expect(Number(products?.bytes)).toBeGreaterThan(0);
    // Each request at $1,000 per million: a tenth of a cent.
    expect(BigInt(products?.cost_nanos ?? "0")).toBe(BigInt(products?.count ?? "0") * 1_000_000n);
    expect(mine.find((row) => row.activity === "email")).toMatchObject({ count: "1", cost_nanos: "10000000" });
    // Another business's activity is its own.
    expect((await usage(bayo.tenantId)).some((row) => row.activity === "ai_read")).toBe(false);
    // Sign-up pages belong to no business.
    expect((await usage(NO_TENANT)).some((row) => row.detail === "auth")).toBe(true);
  });

  it("counts storefront visits for the business whose page it is", async () => {
    await request(http).patch("/api/v1/organizations/current/profile").set(auth(ada.token)).send({ handle: "ada-fabrics" }).expect(200);
    await request(http).post("/api/v1/online/listings").set(auth(ada.token)).send({ productId: adaProduct }).expect(201);
    await request(http).put("/api/v1/online/settings").set(auth(ada.token)).send({ published: true }).expect(200);
    await request(http).get("/api/v1/public/storefronts/ada-fabrics").expect(200);
    await app.get(MeterService).flush();
    expect((await usage(ada.tenantId)).find((row) => row.activity === "request" && row.detail === "storefront")?.count).toBe("1");
  });

  it("runs the daily job only for Cloud Scheduler's secret: storage per business and Google's bill", async () => {
    await request(http).post("/api/internal/v1/costs/run").expect(404);
    const bill = app.get<FixedGoogleBill>(GOOGLE_BILL_SOURCE);
    bill.lines = [
      { day: today, service: "Cloud SQL", currency: "USD", cost: "1.234567", credits: "0" },
      { day: today, service: "Vertex AI", currency: "USD", cost: "0.5", credits: "-0.1" },
      { day: "2020-01-01", service: "Cloud SQL", currency: "USD", cost: "9", credits: "0" },
    ];
    const ran = (await request(http).post("/api/internal/v1/costs/run").set("x-bizora-cron", CRON).expect(200)).body.data;
    expect(ran).toMatchObject({ day: today, billLines: 2 });
    expect(ran.businessesMeasured).toBeGreaterThanOrEqual(2);
    const stored = (await usage(ada.tenantId)).find((row) => row.activity === "storage");
    expect(Number(stored?.bytes)).toBeGreaterThan(1000);
    // Running again replaces the day's bill and storage rather than adding to them.
    await request(http).post("/api/internal/v1/costs/run").set("x-bizora-cron", CRON).expect(200);
    const google = await client.query<{ total: string }>("SELECT sum(cost_micros + credits_micros)::text AS total FROM cost_google_daily");
    expect(google.rows[0]?.total).toBe("1634567");
    expect((await usage(ada.tenantId)).filter((row) => row.activity === "storage")).toHaveLength(1);
  });

  it("shows totals, Google's bill, other services and each business to finance, and shares what is not measured", async () => {
    await request(http).get("/api/admin/v1/costs").set(as(helper)).expect(403);
    await request(http)
      .post("/api/admin/v1/costs/fixed")
      .set(as(money))
      .send({ name: "GitHub", provider: "other", monthlyUsd: "300", startsOn: "2026-01-01" })
      .expect(201);
    await request(http)
      .post("/api/admin/v1/costs/fixed")
      .set(as(money))
      .send({ name: "Cloud SQL estimate", provider: "google", monthlyUsd: "30", startsOn: "2026-01-01" })
      .expect(201);
    // Two My Books receipt reads: they have no business, so they get a row of their own, not Bukzora's (ADR-124).
    await client.query(
      "INSERT INTO cost_usage_daily (day, tenant_id, activity, detail, count, tokens_in, tokens_out, cost_nanos) VALUES ($1, $2, 'ai_read', 'space_receipt', 2, 3600, 800, 1500000)",
      [today, NO_TENANT],
    );
    const day = (await request(http).get(`/api/admin/v1/costs?period=day&ending=${today}`).set(as(money)).expect(200)).body.data;
    expect(day.series).toHaveLength(30);
    // Google's own bill replaces the Google estimate on a billed day.
    expect(day.totals.googleMicros).toBe("1634567");
    expect(day.google.map((line: { service: string }) => line.service)).toEqual(["Cloud SQL", "Vertex AI"]);
    expect(day.fixed.map((item: { name: string }) => item.name)).toEqual(["GitHub"]);
    const github = BigInt(day.fixed[0].inPeriodMicros);
    expect(github).toBe(300_000_000n / BigInt(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()));
    expect(BigInt(day.totals.totalMicros)).toBe(1_634_567n + github);
    // Every business's measured activity plus its share of the rest adds up to the whole.
    const lines = day.businesses as { tenantId: string | null; kind: string; name: string; totalMicros: string; measuredMicros: string; aiReads: string }[];
    const sum = lines.reduce((total, line) => total + BigInt(line.totalMicros), 0n);
    expect(Number(BigInt(day.totals.totalMicros) - sum)).toBeLessThanOrEqual(lines.length);
    const adaLine = lines.find((line) => line.tenantId === ada.tenantId);
    expect(adaLine).toMatchObject({ name: "Ada Fabrics", aiReads: "1" });
    expect(lines.find((line) => line.kind === "bukzora")).toMatchObject({ tenantId: null, name: "Bukzora itself (sign-in, admin, jobs)", aiReads: "0" });
    expect(lines.find((line) => line.kind === "my_books")).toMatchObject({ tenantId: null, aiReads: "2", measuredMicros: "1500" });
    expect(day.activities.some((line: { activity: string; detail: string }) => line.activity === "ai_read" && line.detail === "products")).toBe(true);

    // One business, by activity.
    const one = (await request(http).get(`/api/admin/v1/costs/businesses/${ada.tenantId}?period=week&ending=${today}`).set(as(money)).expect(200)).body.data;
    expect(one.name).toBe("Ada Fabrics");
    expect(one.series).toHaveLength(12);
    expect(one.activities.find((line: { activity: string }) => line.activity === "ai_read")).toMatchObject({ tokensIn: "6000", tokensOut: "3000", costMicros: "12000" });
    await request(http).get("/api/admin/v1/costs/businesses/not-an-id").set(as(money)).expect(404);
  });

  it("lets finance change a price from a day, prices those days again, and logs it", async () => {
    await request(http).post("/api/admin/v1/costs/rates").set(as(helper)).send({ key: "ai.output", usd: "4", effectiveFrom: today, reason: "New price" }).expect(403);
    await request(http).post("/api/admin/v1/costs/rates").set(as(money)).send({ key: "ai.output", usd: "4", effectiveFrom: today, reason: "" }).expect(400);
    const set = (await request(http).post("/api/admin/v1/costs/rates").set(as(money)).send({ key: "ai.output", usd: "4", effectiveFrom: today, reason: "Google changed the price" }).expect(201)).body.data;
    expect(set.repriced).toBeGreaterThan(0);
    expect(set.rates.find((rate: { key: string }) => rate.key === "ai.output")).toMatchObject({ usd: "4", since: today });
    // 6000 × $1/M + 3000 × $4/M = $0.018.
    expect((await usage(ada.tenantId)).find((row) => row.activity === "ai_read")?.cost_nanos).toBe("18000000");
    const log = await client.query<{ action: string }>("SELECT action FROM admin_audit WHERE action LIKE 'costs.%' ORDER BY created_at");
    expect(log.rows.map((row) => row.action)).toEqual(["costs.fixed_added", "costs.fixed_added", "costs.rate_set"]);
    const settings = (await request(http).get("/api/admin/v1/costs/settings").set(as(money)).expect(200)).body.data;
    expect(settings.googleBill).toMatchObject({ connected: false, lastDay: today });
    expect(settings.fixed).toHaveLength(2);
  });
});
