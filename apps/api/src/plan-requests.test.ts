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
const BANK = { companyName: "Bukzora Technologies Ltd", companyAddress: "12 Allen Avenue, Ikeja", companyContact: "billing@bizora.test", bankName: "GTBank", accountName: "Bukzora Technologies Ltd", accountNumber: "0123456789", paymentNote: "Transfers only", reason: "Our billing account" };
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
const TERMS = {
  paymentConditions: "Pay the exact amount by bank transfer before the offer ends, with the reference.",
  refundPolicy: "Full refund before the plan starts, and within 7 days of it starting. After that, no refund; the plan runs to its end date.",
  reason: "Shorter wording for the pilot",
};

describe("ADR-097: an upgrade asked with its price, offered as asked, paid with evidence, recorded and confirmed by two people", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let money2 = "";
  let helper = "";
  let audit = "";
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  let requestId = "";
  let paymentId = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const today = async () => (await client.query<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS d")).rows[0]?.d ?? "";
  const mine = async (token = owner.token) => (await request(http).get("/api/v1/plan/request").set(auth(token)).expect(200)).body.data;
  const kinds = async (token: string) => (await request(http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as { kind: string; data: Record<string, string> }[];
  const detail = async (cookie: string, id = requestId) => (await request(http).get(`/api/admin/v1/plan-requests/${id}`).set(as(cookie)).expect(200)).body.data;
  const told = async (cookie: string) => (await request(http).get("/api/admin/v1/notifications").set(as(cookie)).expect(200)).body.data as { unread: number; items: { id: string; kind: string; title: string; body: string; link: string; read: boolean }[] };
  const pay = (amountMinor: string, file = { contentType: "image/png", dataBase64: PNG }) => ({ amountMinor, method: "transfer", paidOn: "2026-01-02", reference: "GTB 1042", evidence: file });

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
    for (const [email, roles] of [["money@bizora.test", ["finance"]], ["money2@bizora.test", ["finance"]], ["helper@bizora.test", ["support"]], ["audit@bizora.test", ["auditor"]]] as const) {
      await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email, name: email.split("@")[0], roles }).expect(201);
    }
    money = await google.signIn(http, "money@bizora.test", "g-money");
    money2 = await google.signIn(http, "money2@bizora.test", "g-money2");
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
    audit = await google.signIn(http, "audit@bizora.test", "g-audit");
    await request(http).put("/api/admin/v1/plans/growth/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "1500000" }, { months: 3, priceMinor: "4000000" }], reason: "Launch prices" }).expect(200);
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("shows owners each plan's price for each length on sale; plans with no price are not offered; staff cannot ask", async () => {
    const options = (await request(http).get("/api/v1/plan/options").set(auth(owner.token)).expect(200)).body.data.items as { code: string; prices: unknown[] }[];
    expect(options.find((item) => item.code === "growth")).toMatchObject({
      name: "Growth",
      limits: { maxBranches: 5, maxStaff: 5 },
      prices: [
        { months: 1, priceMinor: "1500000", currency: "NGN" },
        { months: 3, priceMinor: "4000000", currency: "NGN" },
      ],
    });
    expect(options.map((item) => item.code)).not.toContain("free");
    expect(options.every((item) => item.prices.length > 0)).toBe(true);
    await request(http).get("/api/v1/plan/options").set(auth(cashier)).expect(403);
    await request(http).post("/api/v1/plan/request").set(auth(cashier)).send({ planCode: "growth", months: 3 }).expect(403);
  });

  it("takes one request at a time, for a plan and length with a price, which it keeps even if the price changes", async () => {
    await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ note: "Not sure" }).expect(400);
    await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ planCode: "growth", months: 6 }).expect(400);
    const asked = await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ planCode: "growth", months: 3, note: "Second shop in January" }).expect(201);
    expect(asked.body.data).toMatchObject({ request: { status: "open", planName: "Growth", months: 3, priceMinor: "4000000", reference: expect.stringMatching(/^R-\d+$/) }, offer: null, terms: null, pay: null });
    requestId = asked.body.data.request.id;
    expect((await request(http).post("/api/v1/plan/request").set(auth(owner.token)).send({ planCode: "growth", months: 1 }).expect(409)).body.error.code).toBe("REQUEST_OPEN");
    await request(http).put("/api/admin/v1/plans/growth/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "1500000" }, { months: 3, priceMinor: "4500000" }], reason: "New prices" }).expect(200);
    expect((await mine()).request.priceMinor).toBe("4000000");
  });

  it("tells staff who can act, in the portal and by email, with the whole request; others are not told", async () => {
    for (const cookie of [boss, money, money2]) {
      const inbox = await told(cookie);
      expect(inbox.unread).toBe(1);
      expect(inbox.items[0]).toMatchObject({ kind: "plan.request", link: `/upgrades/${requestId}`, read: false });
      expect(inbox.items[0]?.title).toMatch(/^New upgrade request R-\d+ from Chika Phones$/);
      expect(inbox.items[0]?.body).toContain("Chika Phones asks for Growth, 3 months, at ₦40,000.00.");
      expect(inbox.items[0]?.body).toContain('They wrote: "Second shop in January"');
    }
    for (const cookie of [helper, audit]) expect((await told(cookie)).items).toEqual([]);
    expect((await client.query("SELECT 1 FROM email_deliveries WHERE kind = 'staff_alert'")).rows).toHaveLength(3);
    const read = await request(http).post("/api/admin/v1/notifications/read").set(as(boss)).send({}).expect(200);
    expect(read.body.data.unread).toBe(0);
  });

  it("keeps Bukzora's bank details and terms; only a super admin writes a new version of the terms", async () => {
    await request(http).put("/api/admin/v1/billing-settings").set(as(money)).send(BANK).expect(200);
    const terms = (await request(http).get("/api/admin/v1/billing-terms").set(as(audit)).expect(200)).body.data.items;
    expect(terms).toEqual([
      expect.objectContaining({ version: 2, reason: "Bizora is now called Bukzora (ADR-104). Nothing else changed." }),
      expect.objectContaining({ version: 1, reason: "First version (draft for review, ADR-097)" }),
    ]);
    expect(terms[0].refundPolicy).toContain("within 7 days of your plan starting");
    await request(http).post("/api/admin/v1/billing-terms").set(as(money)).send(TERMS).expect(403);
    await request(http).post("/api/admin/v1/billing-terms").set(as(boss)).send({ ...TERMS, reason: "" }).expect(400);
    const saved = await request(http).post("/api/admin/v1/billing-terms").set(as(boss)).send(TERMS).expect(201);
    expect(saved.body.data.items.map((item: { version: number; by: string | null }) => [item.version, item.by])).toEqual([
      [3, "boss"],
      [2, null],
      [1, null],
    ]);
  });

  it("makes exactly the offer the owner asked for, at the price kept, for 7 days, with the newest terms; nothing typed", async () => {
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offer`).set(as(helper)).expect(403);
    const offered = await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offer`).set(as(money)).expect(200);
    expect(offered.body.data).toMatchObject({ request: { status: "offered" }, offer: { planName: "Growth", months: 3, priceMinor: "4000000", termsVersion: 3, by: "money" } });
    expect(offered.body.data.offer.validUntil).toBe((await client.query<{ d: string }>("SELECT to_char($1::date + 7, 'YYYY-MM-DD') AS d", [await today()])).rows[0]?.d);
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offer`).set(as(money)).expect(409);

    const now = await mine();
    expect(now.offer).toMatchObject({ planName: "Growth", months: 3, priceMinor: "4000000", expired: false });
    expect(now.terms).toMatchObject({ version: 3, paymentConditions: TERMS.paymentConditions, refundPolicy: TERMS.refundPolicy, accepted: false });
    // Where to pay is shown only once the conditions and refund policy are accepted.
    expect(now.pay).toBeNull();
    expect((await kinds(owner.token)).filter((item) => item.kind === "plan.offer")).toHaveLength(1);
    expect(await kinds(cashier)).toEqual([]);
    expect((await client.query("SELECT 1 FROM email_deliveries WHERE kind = 'plan_offer'")).rows).toHaveLength(1);
  });

  it("needs the owner to accept the terms they were shown before sending a payment", async () => {
    expect((await request(http).post("/api/v1/plan/request/payment").set(auth(owner.token)).send(pay("4000000")).expect(409)).body.error.code).toBe("TERMS_NOT_ACCEPTED");
    expect((await request(http).post("/api/v1/plan/request/terms").set(auth(owner.token)).send({ version: 2, accept: true }).expect(409)).body.error.code).toBe("TERMS_CHANGED");
    await request(http).post("/api/v1/plan/request/terms").set(auth(owner.token)).send({ version: 3, accept: false }).expect(400);
    const accepted = (await request(http).post("/api/v1/plan/request/terms").set(auth(owner.token)).send({ version: 3, accept: true }).expect(200)).body.data;
    expect(accepted.terms).toMatchObject({ accepted: true, acceptedBy: "Chika Phones Owner" });
    expect(accepted.pay).toEqual({ bankName: "GTBank", accountName: "Bukzora Technologies Ltd", accountNumber: "0123456789", note: "Transfers only", reference: accepted.request.reference });
  });

  it("takes what the owner paid with a photo or PDF, refuses anything else, and tells finance, saying when it is short", async () => {
    await request(http).post("/api/v1/plan/request/payment").set(auth(owner.token)).send(pay("4000000", { contentType: "image/png", dataBase64: PDF })).expect(400);
    await request(http).post("/api/v1/plan/request/payment").set(auth(owner.token)).send({ ...pay("4000000"), paidOn: "2999-01-01" }).expect(400);
    const sent = (await request(http).post("/api/v1/plan/request/payment").set(auth(owner.token)).send(pay("3500000")).expect(200)).body.data;
    expect(sent).toMatchObject({ request: { status: "paid_claimed" }, evidence: { amountMinor: "3500000", method: "transfer", reference: "GTB 1042", status: "waiting" } });
    expect((await request(http).post("/api/v1/plan/request/cancel").set(auth(owner.token)).expect(409)).body.error.code).toBe("PAYMENT_SENT");
    const alert = (await told(money)).items[0];
    expect(alert?.title).toMatch(/^Payment to check: R-\d+ from Chika Phones$/);
    expect(alert?.body).toContain("That is ₦5,000.00 short.");
  });

  it("shows finance the request, the business and the evidence, but no timeline; support cannot open it", async () => {
    await request(http).get(`/api/admin/v1/plan-requests/${requestId}`).set(as(helper)).expect(403);
    const seen = await detail(money);
    expect(seen).toMatchObject({
      request: { status: "paid_claimed", planName: "Growth", months: 3, priceMinor: "4000000", termsVersion: 3, termsAcceptedBy: "Chika Phones Owner" },
      business: { id: owner.tenantId, name: "Chika Phones", owner: { email: "owner@upgrade.test" }, plan: { name: "Free" } },
      evidence: [{ amountMinor: "3500000", againstOffer: "-500000", status: "waiting", fileType: "image/png" }],
      can: { offer: false, sendBack: true, record: false, confirm: false },
      timeline: null,
    });
    const file = await request(http).get(`/api/admin/v1/plan-requests/${requestId}/evidence/${seen.evidence[0].id}`).set(as(money)).expect(200);
    expect(file.headers["content-type"]).toBe("image/png");
  });

  it("will not record a short payment; it goes back to the owner with the reason, who sends it again", async () => {
    expect((await request(http).post(`/api/admin/v1/plan-requests/${requestId}/record`).set(as(money)).send({ seenInAccount: true }).expect(409)).body.error.code).toBe("SHORT");
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/send-back`).set(as(money)).send({}).expect(400);
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/send-back`).set(as(money)).send({ reason: "We received ₦35,000. Pay the other ₦5,000 and send both receipts." }).expect(200);
    const back = await mine();
    expect(back.request).toMatchObject({ status: "offered", sentBackReason: "We received ₦35,000. Pay the other ₦5,000 and send both receipts." });
    expect(back.pay).not.toBeNull();
    expect((await kinds(owner.token)).some((item) => item.kind === "plan.sent_back")).toBe(true);
    await request(http).post("/api/v1/plan/request/payment").set(auth(owner.token)).send(pay("4000000", { contentType: "application/pdf", dataBase64: PDF })).expect(200);
  });

  it("records the payment exactly as sent, once staff confirm they saw the money; the recorder cannot switch the plan on", async () => {
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/record`).set(as(money)).send({}).expect(400);
    const recorded = (await request(http).post(`/api/admin/v1/plan-requests/${requestId}/record`).set(as(money)).send({ seenInAccount: true }).expect(200)).body.data;
    expect(recorded).toMatchObject({ request: { status: "payment_recorded", recordedBy: "money" }, payment: { amountMinor: "4000000", method: "transfer", reference: "GTB 1042", voided: false }, can: { confirm: false }, twoPeople: "someone_else" });
    paymentId = recorded.payment.id;
    const row = (await client.query<{ proof_type: string; note: string }>("SELECT proof_type, note FROM billing_payments WHERE id = $1", [paymentId])).rows[0];
    expect(row).toMatchObject({ proof_type: "application/pdf", note: expect.stringMatching(/^Upgrade request R-\d+$/) });
    expect((await kinds(owner.token)).some((item) => item.kind === "plan.payment_recorded")).toBe(true);
    expect((await request(http).post(`/api/admin/v1/plan-requests/${requestId}/confirm`).set(as(money)).expect(403)).body.error.code).toBe("SECOND_PERSON");
    expect((await request(http).post(`/api/admin/v1/plan-requests/${requestId}/close`).set(as(money2)).send({ reason: "Changing my mind" }).expect(409)).body.error.code).toBe("PAYMENT_RECORDED");
  });

  it("a second person rejects the upgrade: the payment is voided and the request goes back to payment review", async () => {
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/reject`).set(as(money2)).send({}).expect(400);
    const rejected = (await request(http).post(`/api/admin/v1/plan-requests/${requestId}/reject`).set(as(money2)).send({ reason: "The reference does not match our statement" }).expect(200)).body.data;
    expect(rejected).toMatchObject({ request: { status: "paid_claimed", recordedBy: null }, can: { record: true } });
    expect((await client.query<{ void_reason: string }>("SELECT void_reason FROM billing_payments WHERE id = $1", [paymentId])).rows[0]?.void_reason).toMatch(/^Upgrade R-\d+ rejected: The reference does not match our statement$/);
  });

  it("a second person reviews and switches the plan on; the owner is told and the request is done", async () => {
    paymentId = (await request(http).post(`/api/admin/v1/plan-requests/${requestId}/record`).set(as(money2)).send({ seenInAccount: true }).expect(200)).body.data.payment.id;
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/confirm`).set(as(money2)).expect(403);
    const done = (await request(http).post(`/api/admin/v1/plan-requests/${requestId}/confirm`).set(as(money)).expect(200)).body.data;
    expect(done.request).toMatchObject({ status: "done", recordedBy: "money2", confirmedBy: "money" });
    expect(done.business.plan.name).toBe("Growth");
    expect(await mine()).toEqual({ request: null, offer: null, terms: null, pay: null, evidence: null });
    expect((await client.query<{ payment_id: string; months: number }>("SELECT payment_id, months FROM subscriptions WHERE tenant_id = $1", [owner.tenantId])).rows).toEqual([{ payment_id: paymentId, months: 3 }]);
    expect((await kinds(owner.token)).find((item) => item.kind === "plan.started")?.data).toMatchObject({ plan: "Growth" });
  });

  it("shows auditors and super admins the whole timeline, by name; the auditor changes nothing", async () => {
    const seen = await detail(audit);
    const steps = (seen.timeline as { action: string; by: string; reason: string | null }[]).filter((step) => step.action !== "opened" && step.action !== "evidence_viewed");
    expect(steps.map((step) => `${step.action}:${step.by}`)).toEqual([
      "requested:Chika Phones Owner",
      "offer_sent:money",
      "terms_accepted:Chika Phones Owner",
      "payment_sent:Chika Phones Owner",
      "sent_back:money",
      "payment_sent:Chika Phones Owner",
      "payment_recorded:money",
      "upgrade_rejected:money2",
      "payment_recorded:money2",
      "upgrade_confirmed:money",
    ]);
    expect(seen.timeline.filter((step: { action: string }) => step.action === "opened").map((step: { by: string }) => step.by)).toEqual(expect.arrayContaining(["money", "audit"]));
    expect(seen.timeline.some((step: { action: string; by: string }) => step.action === "evidence_viewed" && step.by === "money")).toBe(true);
    expect((await detail(boss)).timeline).not.toBeNull();
    await request(http).post(`/api/admin/v1/plan-requests/${requestId}/offer`).set(as(audit)).expect(403);
    const logged = (await client.query<{ action: string }>("SELECT DISTINCT action FROM admin_audit WHERE action LIKE 'billing.%' ORDER BY action")).rows.map((row) => row.action);
    expect(logged).toEqual(expect.arrayContaining(["billing.offer_sent", "billing.payment_sent_back", "billing.payment_recorded", "billing.upgrade_rejected", "billing.plan_started", "billing.evidence_viewed", "billing.terms_changed"]));
  });

  it("lets a super admin record and confirm alone, marked on the timeline", async () => {
    const asked = (await request(http).post("/api/v1/plan/request").set(auth(other.token)).send({ planCode: "growth", months: 1 }).expect(201)).body.data.request.id as string;
    await request(http).post(`/api/admin/v1/plan-requests/${asked}/offer`).set(as(boss)).expect(200);
    await request(http).post("/api/v1/plan/request/terms").set(auth(other.token)).send({ version: 3, accept: true }).expect(200);
    await request(http).post("/api/v1/plan/request/payment").set(auth(other.token)).send(pay("1500000")).expect(200);
    await request(http).post(`/api/admin/v1/plan-requests/${asked}/record`).set(as(boss)).send({ seenInAccount: true }).expect(200);
    expect((await detail(boss, asked)).twoPeople).toBe("super_admin_may");
    const done = await request(http).post(`/api/admin/v1/plan-requests/${asked}/confirm`).set(as(boss)).expect(200);
    const confirmed = (done.body.data.timeline as { action: string; data: { sameAsRecorder?: boolean } }[]).find((step) => step.action === "upgrade_confirmed");
    expect(confirmed?.data.sameAsRecorder).toBe(true);
  });

  it("renews an offer that ended before payment, and closes requests made before prices were kept", async () => {
    const asked = (await request(http).post("/api/v1/plan/request").set(auth(other.token)).send({ planCode: "growth", months: 1 }).expect(201)).body.data.request.id as string;
    await request(http).post(`/api/admin/v1/plan-requests/${asked}/offer`).set(as(money)).expect(200);
    expect((await request(http).post("/api/v1/plan/request/new-offer").set(auth(other.token)).expect(409)).body.error.code).toBe("OFFER_VALID");
    await client.query("UPDATE plan_offers SET valid_until = valid_until - 30 WHERE request_id = $1", [asked]);
    expect((await request(http).post("/api/v1/plan/request/terms").set(auth(other.token)).send({ version: 3, accept: true }).expect(409)).body.error.code).toBe("OFFER_EXPIRED");
    const renewed = (await request(http).post("/api/v1/plan/request/new-offer").set(auth(other.token)).expect(200)).body.data;
    expect(renewed).toMatchObject({ request: { status: "open" }, offer: null });
    await request(http).post(`/api/admin/v1/plan-requests/${asked}/offer`).set(as(money)).expect(200);
    await request(http).post("/api/v1/plan/request/cancel").set(auth(other.token)).expect(200);

    // A request from before ADR-097 has no price: it cannot be offered, only closed.
    await client.query("INSERT INTO plan_requests (id, tenant_id, requested_by_name, note) VALUES (gen_random_uuid(), $1, 'Old owner', 'How much for 3 shops?')", [other.tenantId]);
    const old = (await request(http).get("/api/admin/v1/plan-requests").set(as(money)).expect(200)).body.data.items.find((item: { status: string }) => item.status === "open");
    expect((await request(http).post(`/api/admin/v1/plan-requests/${old.id}/offer`).set(as(money)).expect(409)).body.error.code).toBe("NO_PRICE");
    await request(http).post(`/api/admin/v1/plan-requests/${old.id}/close`).set(as(money)).send({ reason: "Asked before prices were shown" }).expect(200);
  });

  it("gives the owner a receipt PDF for the payment; other businesses and cashiers cannot", async () => {
    const pdf = await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(owner.token)).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(other.token)).expect(404);
    await request(http).get(`/api/v1/plan/payments/${paymentId}/receipt`).set(auth(cashier)).expect(403);
  });
});
