import "reflect-metadata";
import { PGlite } from "@electric-sql/pglite";
import type { AppEnv } from "@bizora/config/env";
import type { INestApplication } from "@nestjs/common";
import { drizzle } from "drizzle-orm/pglite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./bootstrap.js";
import { schema } from "./db/schema.js";
import { loadMigrationSql } from "./db/sql.js";
import { createLogger } from "./logging.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, product, shop, staff, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const FREE_ALL_OFF = { name: "Free", maxBranches: 2, maxStaff: 1, maxDevices: 1, aiMonthlyCredits: 200, features: { ai: false, online: false, whatsapp_automation: false }, reason: "Paid features from January" };
const FREE_ALL_ON = { ...FREE_ALL_OFF, features: { ai: true, online: true, whatsapp_automation: true }, reason: "Back on for tests" };
const PDF = Buffer.from("%PDF-1.4\n% bank transfer\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF").toString("base64");

describe("ADR-087: plans, payments and subscriptions", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let helper = "";
  let owner: Shop;
  let cashier = "";
  let firstPayment = "";
  let firstPlan = "";
  let saleId = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const plan = async () => (await request(http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data;
  const today = async () => (await client.query<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS d")).rows[0]?.d ?? "";
  const add = async (date: string, interval: string) => (await client.query<{ d: string }>(`SELECT to_char(($1::date + interval '${interval}')::date, 'YYYY-MM-DD') AS d`, [date])).rows[0]?.d ?? "";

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
    };
    client = new PGlite();
    for (const migration of await loadMigrationSql()) await client.exec(migration.sql);
    app = await createApp(env, drizzle(client, { schema }), createLogger("error"));
    await app.init();
    http = app.getHttpServer();
    owner = await shop(http, "owner@plans.test", "Ngozi Foods");
    cashier = await staff(http, owner, "cashier@plans.test", "CASHIER");
    // A live storefront, and a sale to send on WhatsApp.
    await request(http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "ngozi-plans" }).expect(200);
    const rice = await product(http, owner.token, "Rice 50kg", "7500000", "10", "bag");
    await request(http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: rice }).expect(201);
    await request(http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    const sold = await request(http).post("/api/v1/sales").set(auth(owner.token)).send({ lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "7500000" }] }).expect(201);
    saleId = sold.body.data.sale?.id ?? sold.body.data.id;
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

  it("lists Free, the example paid plans without prices, and internal plans; only Finance and super admins change them", async () => {
    const listed = await request(http).get("/api/admin/v1/plans").set(as(helper)).expect(200);
    const byCode = Object.fromEntries(listed.body.data.items.map((item: { code: string }) => [item.code, item]));
    expect(byCode.free).toMatchObject({ kind: "free", limits: { maxBranches: 2, maxStaff: 1, maxDevices: 1, aiMonthlyCredits: 200 }, features: { ai: true, online: true, whatsapp_automation: true } });
    expect(byCode.growth).toMatchObject({ kind: "paid", prices: [], limits: { maxBranches: 5, maxStaff: 5 } });
    expect(byCode.business).toMatchObject({ kind: "internal" });
    await request(http).put("/api/admin/v1/plans/growth/prices").set(as(helper)).send({ prices: [{ months: 1, priceMinor: "1500000" }], reason: "Launch prices" }).expect(403);
    await request(http).put("/api/admin/v1/plans/free/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "100" }], reason: "Should fail" }).expect(409);
    const priced = await request(http)
      .put("/api/admin/v1/plans/growth/prices")
      .set(as(money))
      .send({ prices: [{ months: 1, priceMinor: "1500000" }, { months: 3, priceMinor: "4000000" }], reason: "Launch prices" })
      .expect(200);
    expect(priced.body.data.items.find((item: { code: string }) => item.code === "growth").prices).toEqual([
      { months: 1, currency: "NGN", priceMinor: "1500000" },
      { months: 3, currency: "NGN", priceMinor: "4000000" },
    ]);
  });

  it("switches paid features off on Free: storefront, enquiries, publishing, photo reads and WhatsApp sending", async () => {
    await request(http).get("/api/v1/public/storefronts/ngozi-plans").expect(200);
    expect((await request(http).get(`/api/v1/sales/${saleId}`).set(auth(owner.token)).expect(200)).body.data.sale.whatsApp.allowed).toBe(true);
    await request(http).patch("/api/admin/v1/plans/free").set(as(money)).send(FREE_ALL_OFF).expect(200);

    await request(http).get("/api/v1/public/storefronts/ngozi-plans").expect(404);
    await request(http).post("/api/v1/public/storefronts/ngozi-plans/enquiries").send({ name: "Bola", phone: "08035550000", consent: true, openedMs: 9000 }).expect(404);
    const online = await request(http).get("/api/v1/online").set(auth(owner.token)).expect(200);
    expect(online.body.data.online).toMatchObject({ live: false, planIncludesOnline: false });
    await request(http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: false }).expect(200);
    const publish = await request(http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(402);
    expect(publish.body.error).toMatchObject({ code: "PLAN_FEATURE", message: expect.stringContaining("Bukzora Online is part of paid plans") });
    expect((await request(http).get("/api/v1/captures/status").set(auth(owner.token)).expect(200)).body.data.enabled).toBe(false);
    expect((await request(http).get(`/api/v1/sales/${saleId}`).set(auth(owner.token)).expect(200)).body.data.sale.whatsApp.allowed).toBe(false);
    // Selling is never blocked by a plan.
    expect((await plan()).plan).toMatchObject({ code: "free", endsOn: null, daysLeft: null });
  });

  it("records a payment with proof; support cannot, and cannot see payments", async () => {
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments`).set(as(helper)).send({ amountMinor: "1500000", method: "transfer", paidOn: await today() }).expect(403);
    await request(http).get(`/api/admin/v1/businesses/${owner.tenantId}/billing`).set(as(helper)).expect(403);
    await request(http)
      .post(`/api/admin/v1/businesses/${owner.tenantId}/payments`)
      .set(as(money))
      .send({ amountMinor: "1500000", method: "transfer", paidOn: await today(), proof: { contentType: "application/pdf", dataBase64: Buffer.from("not a pdf at all").toString("base64") } })
      .expect(400);
    const paid = await request(http)
      .post(`/api/admin/v1/businesses/${owner.tenantId}/payments`)
      .set(as(money))
      .send({ amountMinor: "1500000", method: "transfer", reference: "GTB 0042", paidOn: await today(), proof: { contentType: "application/pdf", dataBase64: PDF } })
      .expect(201);
    firstPayment = paid.body.data.paymentId;
    // A phone photo of a transfer slip near the 1 MB cap still goes through.
    const bigPdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(900_000, 32), Buffer.from("\n%%EOF")]).toString("base64");
    await request(http)
      .post(`/api/admin/v1/businesses/${owner.tenantId}/payments`)
      .set(as(money))
      .send({ amountMinor: "1", method: "other", paidOn: await today(), proof: { contentType: "application/pdf", dataBase64: bigPdf } })
      .expect(201)
      .then((big) => request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments/${big.body.data.paymentId}/void`).set(as(money)).send({ reason: "Size check only" }).expect(200));
    expect(paid.body.data.payments[0]).toMatchObject({ amountMinor: "1500000", method: "transfer", bankReference: "GTB 0042", hasProof: true, recordedBy: "money", usedBySubscription: false });
    const proof = await request(http).get(`/api/admin/v1/businesses/${owner.tenantId}/payments/${firstPayment}/proof`).set(as(money)).expect(200);
    expect(proof.headers["content-type"]).toBe("application/pdf");
  });

  it("switches a paid plan on from today for a month; its features and numbers apply at once", async () => {
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "payment", planCode: "growth", months: 12, paymentId: firstPayment }).expect(409);
    const started = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "payment", planCode: "growth", months: 1, paymentId: firstPayment }).expect(201);
    firstPlan = started.body.data.subscriptionId;
    const start = await today();
    const end = await add(await add(start, "1 month"), "-1 day");
    expect(started.body.data.subscriptions[0]).toMatchObject({ planName: "Growth", startsOn: start, endsOn: end, source: "payment", state: "running", createdBy: "money" });
    expect((await plan()).plan).toMatchObject({ code: "growth", name: "Growth", endsOn: end, source: "payment" });
    expect((await plan()).limits.max_branches).toBe(5);
    await request(http).get("/api/v1/public/storefronts/ngozi-plans").expect(404); // Still unpublished by the owner.
    await request(http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    await request(http).get("/api/v1/public/storefronts/ngozi-plans").expect(200);
    expect((await request(http).get(`/api/v1/sales/${saleId}`).set(auth(owner.token)).expect(200)).body.data.sale.whatsApp.allowed).toBe(true);
    // The same payment never pays twice, and a payment in use cannot be voided.
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "payment", planCode: "growth", months: 1, paymentId: firstPayment }).expect(409);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments/${firstPayment}/void`).set(as(money)).send({ reason: "Wrong business" }).expect(409);
  });

  it("keeps what was paid for when the plan changes later", async () => {
    const growth = (await request(http).get("/api/admin/v1/plans").set(as(money)).expect(200)).body.data.items.find((item: { code: string }) => item.code === "growth");
    await request(http)
      .patch("/api/admin/v1/plans/growth")
      .set(as(money))
      .send({ name: "Growth", maxBranches: 3, maxStaff: growth.limits.maxStaff, maxDevices: growth.limits.maxDevices, aiMonthlyCredits: 1500, features: growth.features, reason: "Fewer shops on Growth from now" })
      .expect(200);
    expect((await plan()).limits.max_branches).toBe(5);
  });

  it("renews after the current plan, ends a plan early, and falls back to Free between plans", async () => {
    const paid = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments`).set(as(money)).send({ amountMinor: "4000000", method: "cash", paidOn: await today() }).expect(201);
    const renewed = await request(http)
      .post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`)
      .set(as(money))
      .send({ source: "payment", planCode: "growth", months: 3, paymentId: paid.body.data.paymentId, start: "after_current" })
      .expect(201);
    const first = renewed.body.data.subscriptions.find((row: { id: string }) => row.id === firstPlan);
    const next = renewed.body.data.subscriptions.find((row: { id: string }) => row.id === renewed.body.data.subscriptionId);
    expect(next.startsOn).toBe(await add(first.endsOn, "1 day"));
    expect(next.state).toBe("waiting");

    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions/${firstPlan}/end`).set(as(money)).send({ reason: "Owner asked to stop" }).expect(200);
    expect((await plan()).plan.code).toBe("free");
    await request(http).get("/api/v1/public/storefronts/ngozi-plans").expect(404);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions/${firstPlan}/end`).set(as(money)).send({ reason: "Again" }).expect(409);
  });

  it("gives free time from today, and ends plans on their date without anyone acting", async () => {
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "free_time", planCode: "growth", days: 14, start: "today" }).expect(400);
    const given = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "free_time", planCode: "growth", days: 14, start: "today", reason: "Trial for a UAT shop" }).expect(201);
    expect((await plan()).plan).toMatchObject({ code: "growth", source: "free_time", daysLeft: 14 });
    // Move it into the past: on the day after its end the business is back on Free.
    await client.query("UPDATE subscriptions SET starts_on = starts_on - 30, ends_on = ends_on - 30 WHERE id = $1", [given.body.data.subscriptionId]);
    expect((await plan()).plan.code).toBe("free");
  });

  it("shows the owner their periods and payments, and nobody else in the business", async () => {
    const history = await request(http).get("/api/v1/plan/history").set(auth(owner.token)).expect(200);
    expect(history.body.data.periods.length).toBe(3);
    expect(history.body.data.payments.map((payment: { amountMinor: string }) => payment.amountMinor).sort()).toEqual(["1500000", "4000000"]);
    expect(JSON.stringify(history.body.data)).not.toContain("money@");
    await request(http).get("/api/v1/plan/history").set(auth(cashier)).expect(403);
  });

  it("voids a payment that pays for nothing, and keeps every step in the Staff log", async () => {
    const stray = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments`).set(as(money)).send({ amountMinor: "500000", method: "pos", paidOn: await today() }).expect(201);
    const voided = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments/${stray.body.data.paymentId}/void`).set(as(money)).send({ reason: "Entered on the wrong business" }).expect(200);
    expect(voided.body.data.payments.find((row: { id: string }) => row.id === stray.body.data.paymentId)).toMatchObject({ voidReason: "Entered on the wrong business" });
    const actions = (await client.query<{ action: string }>("SELECT DISTINCT action FROM admin_audit WHERE action LIKE 'billing.%' OR action LIKE 'plan.%' ORDER BY action")).rows.map((row) => row.action);
    expect(actions).toEqual(["billing.free_time_given", "billing.payment_recorded", "billing.payment_voided", "billing.plan_ended", "billing.plan_started", "billing.proof_viewed", "plan.changed", "plan.prices_changed"]);
    await request(http).patch("/api/admin/v1/plans/free").set(as(money)).send(FREE_ALL_ON).expect(200);
  });
});
