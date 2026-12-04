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
import { auth, shop, staff, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const BANK = { companyName: "Bizora Technologies Ltd", companyAddress: "12 Allen Avenue, Ikeja", companyContact: "billing@bizora.test", bankName: "GTBank", accountName: "Bizora Technologies Ltd", accountNumber: "0123456789", paymentNote: "Transfers only", reason: "Our billing account" };

describe("ADR-088: asking to upgrade, offers, bank details and receipts", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let helper = "";
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  let requestId = "";
  let paymentId = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const today = async () => (await client.query<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS d")).rows[0]?.d ?? "";
  const mine = async () => (await request(http).get("/api/v1/plan/request").set(auth(owner.token)).expect(200)).body.data;
  const kinds = async (token: string) => ((await request(http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as { kind: string; data: Record<string, string> }[]);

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
    owner = await shop(http, "owner@upgrade.test", "Chika Phones");
    other = await shop(http, "owner@elsewhere.test", "Elsewhere Stores");
    cashier = await staff(http, owner, "cashier@upgrade.test", "CASHIER");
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

  it("shows owners the paid plans by what they allow, never their prices; staff cannot ask", async () => {
    await request(http).put("/api/admin/v1/plans/growth/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "1500000" }], reason: "Launch prices" }).expect(200);
    const options = await request(http).get("/api/v1/plan/options").set(auth(owner.token)).expect(200);
    const growth = options.body.data.items.find((item: { code: string }) => item.code === "growth");
    expect(growth).toMatchObject({ name: "Growth", limits: { maxBranches: 5, maxStaff: 5 }, features: { ai: true, online: true } });
    expect(JSON.stringify(options.body.data)).not.toContain("1500000");
    expect(options.body.data.items.map((item: { code: string }) => item.code)).not.toContain("free");
    await request(http).get("/api/v1/plan/options").set(auth(cashier)).expect(403);
    await request(http).post("/api/v1/plan/request").set(auth(cashier)).send({}).expect(403);
  });

  it("takes one request at a time", async () => {
    await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ planCode: "free" }).expect(400);
    const asked = await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ planCode: "growth", months: 3, note: "We are opening a second shop in January" }).expect(201);
    expect(asked.body.data).toMatchObject({ request: { status: "open", planName: "Growth", months: 3, reference: expect.stringMatching(/^R-\d+$/) }, offer: null, pay: null });
    requestId = asked.body.data.request.id;
    const again = await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({}).expect(409);
    expect(again.body.error.code).toBe("REQUEST_OPEN");
  });

  it("lists requests for Finance, not for Support", async () => {
    await request(http).get("/api/admin/v1/plan-requests").set(as(helper)).expect(403);
    const listed = await request(http).get("/api/admin/v1/plan-requests").set(as(money)).expect(200);
    expect(listed.body.data.items).toEqual([
      expect.objectContaining({ id: requestId, business: "Chika Phones", status: "open", wantedPlan: "Growth", months: 3, note: "We are opening a second shop in January", offer: null }),
    ]);
  });

  it("keeps Bizora's bank and receipt details, changed only by Finance", async () => {
    await request(http).put("/api/admin/v1/billing-settings").set(as(helper)).send(BANK).expect(403);
    await request(http).put("/api/admin/v1/billing-settings").set(as(money)).send({ ...BANK, accountNumber: "01-23" }).expect(400);
    const saved = await request(http).put("/api/admin/v1/billing-settings").set(as(money)).send(BANK).expect(200);
    expect(saved.body.data).toMatchObject({ bankName: "GTBank", accountNumber: "0123456789", companyName: "Bizora Technologies Ltd" });
  });

  it("sends an offer at the list price, or another price, and tells the owner in the app and by email", async () => {
    const noPrice = await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offers`).set(as(money)).send({ planCode: "growth", months: 3 }).expect(409);
    expect(noPrice.body.error.code).toBe("NO_PRICE");
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offers`).set(as(helper)).send({ planCode: "growth", months: 1 }).expect(403);
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offers`).set(as(money)).send({ planCode: "growth", months: 1, validDays: 7 }).expect(201);
    const sent = await request(http)
      .post(`/api/admin/v1/plan-requests/${requestId}/offers`)
      .set(as(money))
      .send({ planCode: "growth", months: 3, priceMinor: "4000000", validDays: 5, message: "Three months for the price of two and a half." })
      .expect(201);
    expect(sent.body.data.items[0]).toMatchObject({ status: "offered", offer: { months: 3, priceMinor: "4000000", listPriceMinor: null, by: "money" } });

    const now = await mine();
    expect(now.offer).toMatchObject({ planName: "Growth", months: 3, priceMinor: "4000000", expired: false, message: "Three months for the price of two and a half." });
    expect(now.pay).toEqual({ bankName: "GTBank", accountName: "Bizora Technologies Ltd", accountNumber: "0123456789", note: "Transfers only", reference: now.request.reference });
    expect((await client.query<{ d: string }>("SELECT valid_until::text AS d FROM plan_offers WHERE request_id = $1 AND withdrawn_at IS NULL", [requestId])).rows[0]?.d).toBe(
      (await client.query<{ d: string }>(`SELECT to_char($1::date + 4, 'YYYY-MM-DD') AS d`, [await today()])).rows[0]?.d,
    );
    expect((await client.query("SELECT 1 FROM plan_offers WHERE request_id = $1", [requestId])).rows).toHaveLength(2);
    expect((await kinds(owner.token)).filter((item) => item.kind === "plan.offer")).toHaveLength(2);
    expect(await kinds(cashier)).toEqual([]);
    const emails = await client.query<{ kind: string; status: string }>("SELECT kind, status FROM email_deliveries WHERE kind = 'plan_offer'");
    expect(emails.rows.length).toBe(2);
  });

  it("lets the owner say they paid, and puts that first for Finance; not after the offer ends", async () => {
    const paid = await request(http).post("/api/v1/plan/request/paid").set(auth(owner.token)).send({ note: "GTB transfer at 10:42" }).expect(201);
    expect(paid.body.data.request).toMatchObject({ status: "paid_claimed", paidNote: "GTB transfer at 10:42" });
    // Another business with a newer open request still comes after a payment to check.
    await request(http).post("/api/v1/plan/request").set(auth(other.token)).send({ note: "How much for 3 shops?" }).expect(201);
    const listed = await request(http).get("/api/admin/v1/plan-requests").set(as(money)).expect(200);
    expect(listed.body.data.items.map((item: { business: string; status: string }) => `${item.business}:${item.status}`)).toEqual(["Chika Phones:paid_claimed", "Elsewhere Stores:open"]);

    await client.query("UPDATE plan_offers SET valid_until = valid_until - 30 WHERE request_id = $1", [requestId]);
    expect((await mine()).offer.expired).toBe(true);
    const late = await request(http).post("/api/v1/plan/request/paid").set(auth(owner.token)).send({}).expect(409);
    expect(late.body.error.code).toBe("OFFER_EXPIRED");
  });

  it("answers the request when the plan is switched on, and tells the owner", async () => {
    const payment = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments`).set(as(money)).send({ amountMinor: "4000000", method: "transfer", reference: "GTB 1042", paidOn: await today() }).expect(201);
    paymentId = payment.body.data.paymentId;
    await request(http).put("/api/admin/v1/plans/growth/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "1500000" }, { months: 3, priceMinor: "4000000" }], reason: "Three months" }).expect(200);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/subscriptions`).set(as(money)).send({ source: "payment", planCode: "growth", months: 3, paymentId, start: "today" }).expect(201);
    expect(await mine()).toEqual({ request: null, offer: null, pay: null });
    expect((await client.query<{ status: string }>("SELECT status FROM plan_requests WHERE id = $1", [requestId])).rows[0]?.status).toBe("done");
    const started = (await kinds(owner.token)).find((item) => item.kind === "plan.started");
    expect(started?.data).toMatchObject({ plan: "Growth", endsOn: expect.stringMatching(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/) });
  });

  it("gives the owner a receipt PDF for each payment; void ones and other businesses' are not theirs", async () => {
    const pdf = await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(owner.token)).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect((pdf.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(other.token)).expect(404);
    await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(cashier)).expect(403);

    const stray = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments`).set(as(money)).send({ amountMinor: "100", method: "cash", paidOn: await today() }).expect(201);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/payments/${stray.body.data.paymentId}/void`).set(as(money)).send({ reason: "Typed by mistake" }).expect(200);
    await request(http).get(`/api/v1/plan/payments/${stray.body.data.paymentId}/receipt`).set(auth(owner.token)).expect(404);
    await request(http).get(`/api/admin/v1/businesses/${owner.tenantId}/payments/${stray.body.data.paymentId}/receipt`).set(as(money)).expect(200);
    await request(http).get(`/api/admin/v1/businesses/${owner.tenantId}/payments/${paymentId}/receipt`).set(as(helper)).expect(403);
  });

  it("lets the owner cancel and Finance close with a reason, each step in the Staff log", async () => {
    await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ note: "Maybe the Business plan later" }).expect(201);
    await request(http).post("/api/v1/plan/request/cancel").set(auth(owner.token)).expect(201);
    await request(http).post("/api/v1/plan/request/cancel").set(auth(owner.token)).expect(404);
    const open = (await request(http).get("/api/admin/v1/plan-requests").set(as(money)).expect(200)).body.data.items[0];
    expect(open.business).toBe("Elsewhere Stores");
    await request(http).post(`/api/admin/v1/plan-requests/${open.id}/close`).set(as(money)).send({}).expect(400);
    await request(http).post(`/api/admin/v1/plan-requests/${open.id}/close`).set(as(money)).send({ reason: "Answered on the phone" }).expect(200);
    await request(http).post(`/api/admin/v1/plan-requests/${open.id}/offers`).set(as(money)).send({ planCode: "growth", months: 1 }).expect(409);
    const all = (await request(http).get("/api/admin/v1/plan-requests?show=all").set(as(money)).expect(200)).body.data.items;
    expect(all.map((item: { status: string }) => item.status).sort()).toEqual(["cancelled", "closed", "done"]);
    const actions = (await client.query<{ action: string }>("SELECT DISTINCT action FROM admin_audit WHERE action IN ('billing.offer_sent', 'billing.request_closed', 'billing.settings_changed', 'billing.receipt_downloaded') ORDER BY action")).rows.map((row) => row.action);
    expect(actions).toEqual(["billing.offer_sent", "billing.receipt_downloaded", "billing.request_closed", "billing.settings_changed"]);
  });
});
