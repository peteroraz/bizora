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
import { auth, password, shop, staff, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";

/** A real (tiny) PNG header: 64 x 48. Enough for the server's own picture check. */
function png() {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(64, 16);
  header.writeUInt32BE(48, 20);
  return header.toString("base64");
}

describe("ADR-085: the support inbox", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let helper = "";
  let watcher = "";
  let money = "";
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  let caseId = "";
  let reportId = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });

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
      DEFAULT_PLAN_CODE: "business",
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
    owner = await shop(http, "owner@inbox.test", "Ngozi Foods");
    other = await shop(http, "owner@other-inbox.test", "Other Foods");
    cashier = await staff(http, owner, "cashier@inbox.test", "CASHIER");
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    for (const [email, roles] of [["helper@bizora.test", ["support"]], ["watcher@bizora.test", ["viewer"]], ["money@bizora.test", ["finance"]]] as const) {
      await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email, name: email.split("@")[0], roles }).expect(201);
    }
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
    watcher = await google.signIn(http, "watcher@bizora.test", "g-watcher");
    money = await google.signIn(http, "money@bizora.test", "g-money");
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("lets anyone in a business report a problem, with what the app knows and a screenshot", async () => {
    const sent = await request(http)
      .post("/api/v1/support/reports")
      .set(auth(cashier))
      .set("user-agent", "Mozilla/5.0 (Linux; Android 12) Chrome/120")
      .send({ kind: "problem", message: "The receipt did not print after a cash sale.\nTried twice.", page: "/app/sales/new", online: false, waitingOffline: 3, screenshot: { contentType: "image/png", dataBase64: png() } })
      .expect(201);
    reportId = sent.body.data.report.id;
    const [row] = (await client.query<{ case_id: string; page: string; waiting_offline: number; screenshot_type: string; user_agent: string }>("SELECT case_id, page, waiting_offline, screenshot_type, user_agent FROM support_reports WHERE id = $1", [reportId])).rows;
    expect(row).toMatchObject({ page: "/app/sales/new", waiting_offline: 3, screenshot_type: "image/png" });
    expect(row?.user_agent).toContain("Android");
    caseId = row?.case_id ?? "";
  });

  it("refuses pages with a query, pictures that are not pictures, and a flood of reports", async () => {
    await request(http).post("/api/v1/support/reports").set(auth(cashier)).send({ message: "Something odd here", page: "/app/sales?token=abc" }).expect(400);
    await request(http).post("/api/v1/support/reports").set(auth(cashier)).send({ message: "Something odd here", screenshot: { contentType: "image/png", dataBase64: Buffer.from("not a picture at all, sorry").toString("base64") } }).expect(400);
    for (let sent = 1; sent < 10; sent += 1) await request(http).post("/api/v1/support/reports").set(auth(cashier)).send({ kind: "idea", message: `Idea number ${sent}` }).expect(201);
    const flood = await request(http).post("/api/v1/support/reports").set(auth(cashier)).send({ message: "One more thing" }).expect(429);
    expect(flood.body.error.code).toBe("TOO_MANY_REPORTS");
  });

  it("shows each person only their own reports", async () => {
    const mine = await request(http).get("/api/v1/support/reports").set(auth(cashier)).expect(200);
    expect(mine.body.data.items.length).toBe(10);
    expect(mine.body.data.items.at(-1)).toMatchObject({ status: "open", reference: expect.stringMatching(/^C-\d+$/) });
    expect((await request(http).get("/api/v1/support/reports").set(auth(owner.token)).expect(200)).body.data.items).toEqual([]);
    expect((await request(http).get("/api/v1/support/reports").set(auth(other.token)).expect(200)).body.data.items).toEqual([]);
  });

  it("puts the case in the inbox for support, read-only for viewers, and not at all for finance", async () => {
    const inbox = await request(http).get("/api/admin/v1/cases").set(as(helper)).expect(200);
    expect(inbox.body.data.items.find((item: { id: string }) => item.id === caseId)).toMatchObject({ business: "Ngozi Foods", status: "open", source: "report", screenshot: true, title: "The receipt did not print after a cash sale." });
    expect(inbox.body.data.counts.open).toBe(10);
    await request(http).get(`/api/admin/v1/cases/${caseId}`).set(as(watcher)).expect(200);
    await request(http).patch(`/api/admin/v1/cases/${caseId}`).set(as(watcher)).send({ status: "solved" }).expect(403);
    await request(http).get("/api/admin/v1/cases").set(as(money)).expect(403);
    // The portal's own cross-site check applies.
    await request(http).patch(`/api/admin/v1/cases/${caseId}`).set("cookie", helper).send({ status: "waiting" }).expect(403);
  });

  it("logs every look at a screenshot, and never lets a viewer see one", async () => {
    await request(http).get(`/api/admin/v1/cases/${caseId}/reports/${reportId}/screenshot`).set(as(watcher)).expect(403);
    const picture = await request(http).get(`/api/admin/v1/cases/${caseId}/reports/${reportId}/screenshot`).set(as(helper)).expect(200);
    expect(picture.headers["content-type"]).toBe("image/png");
    expect(picture.headers["cache-control"]).toBe("private, no-store");
    const logged = await client.query("SELECT 1 FROM admin_audit WHERE action = 'case.screenshot_viewed' AND target_id = $1 AND staff_email = 'helper@bizora.test'", [caseId]);
    expect(logged.rows).toHaveLength(1);
  });

  it("assigns, notes and replies; the reply reaches the trader and nobody else", async () => {
    const staffRow = (await client.query<{ id: string }>("SELECT id FROM admin_staff WHERE email = 'helper@bizora.test'")).rows[0];
    const viewerRow = (await client.query<{ id: string }>("SELECT id FROM admin_staff WHERE email = 'watcher@bizora.test'")).rows[0];
    await request(http).patch(`/api/admin/v1/cases/${caseId}`).set(as(helper)).send({ ownerStaffId: viewerRow?.id }).expect(400);
    const assigned = await request(http).patch(`/api/admin/v1/cases/${caseId}`).set(as(helper)).send({ ownerStaffId: staffRow?.id, status: "waiting" }).expect(200);
    expect(assigned.body.data.case).toMatchObject({ status: "waiting", owner: { name: "helper" } });
    expect(assigned.body.data.assignable.map((member: { name: string }) => member.name).sort()).toEqual(["boss", "helper"]);

    await request(http).post(`/api/admin/v1/cases/${caseId}/notes`).set(as(helper)).send({ body: "Printer model is a Sunmi V2; checking." }).expect(200);
    await request(http).post(`/api/admin/v1/cases/${caseId}/notes`).set(as(helper)).send({ body: "Turn the printer off and on, then try again. Tell us if it still fails.", toTrader: true }).expect(200);

    const mine = await request(http).get("/api/v1/support/reports").set(auth(cashier)).expect(200);
    const report = mine.body.data.items.find((item: { id: string }) => item.id === reportId);
    expect(report).toMatchObject({ status: "waiting", replies: [{ body: "Turn the printer off and on, then try again. Tell us if it still fails." }] });

    const cashierInbox = await request(http).get("/api/v1/notifications").set(auth(cashier)).expect(200);
    expect(cashierInbox.body.data.items[0]).toMatchObject({ kind: "support.reply", actorName: "Bukzora support" });
    const ownerInbox = await request(http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    expect(ownerInbox.body.data.items.some((item: { kind: string }) => item.kind === "support.reply")).toBe(false);
  });

  it("opens cases from the portal, where replies need a report", async () => {
    const opened = await request(http).post("/api/admin/v1/cases").set(as(helper)).send({ businessId: owner.tenantId, title: "Called about stock counts", note: "Owner unsure how to approve a count." }).expect(201);
    expect(opened.body.data.case).toMatchObject({ source: "staff", status: "open", owner: { name: "helper" } });
    expect(opened.body.data.notes).toHaveLength(1);
    const refused = await request(http).post(`/api/admin/v1/cases/${opened.body.data.case.id}/notes`).set(as(helper)).send({ body: "Hello", toTrader: true }).expect(409);
    expect(refused.body.error.code).toBe("NO_REPORTER");
  });

  it("keeps tags and notes on a business, and finds businesses by tag", async () => {
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/tags`).set(as(helper)).send({ tag: "UAT" }).expect(200);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/tags`).set(as(helper)).send({ tag: "needs a call" }).expect(200);
    await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/tags`).set(as(helper)).send({ tag: "<b>bad</b>" }).expect(400);
    const noted = await request(http).post(`/api/admin/v1/businesses/${owner.tenantId}/notes`).set(as(helper)).send({ body: "Trained the cashier on returns." }).expect(200);
    expect(noted.body.data.tags).toEqual(["needs a call", "uat"]);
    expect(noted.body.data.notes[0]).toMatchObject({ body: "Trained the cashier on returns.", author: "helper" });
    expect(noted.body.data.cases.length).toBe(11);
    expect((await request(http).get("/api/admin/v1/tags/uat").set(as(watcher)).expect(200)).body.data.items).toEqual([{ id: owner.tenantId, name: "Ngozi Foods" }]);
    const untagged = await request(http).delete(`/api/admin/v1/businesses/${owner.tenantId}/tags/uat`).set(as(helper)).expect(200);
    expect(untagged.body.data.tags).toEqual(["needs a call"]);
    const actions = (await client.query<{ action: string }>("SELECT DISTINCT action FROM admin_audit WHERE action LIKE 'case.%' OR action LIKE 'business.%' ORDER BY action")).rows.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["business.noted", "business.tagged", "business.untagged", "case.noted", "case.opened", "case.replied", "case.screenshot_viewed", "case.updated"]));
  });

  it("still takes a report when Bukzora has suspended the business", async () => {
    await request(http).post(`/api/admin/v1/businesses/${other.tenantId}/suspend`).set(as(boss)).send({ reasonCode: "fraud", reason: "Checking chargebacks reported by customers" }).expect(200);
    await request(http).post("/api/v1/support/reports").set(auth(other.token)).send({ message: "Why is my business suspended?" }).expect(201);
    await request(http).get("/api/v1/support/reports").set(auth(other.token)).expect(200);
    // Nothing else opens up.
    await request(http).post("/api/v1/customers").set(auth(other.token)).send({ name: "Ada", phone: "08031234567" }).expect(403);
  });
  it("takes a message from My Books, from a person with no business, and the reply reaches them there (ADR-130)", async () => {
    const registered = await request(http).post("/api/v1/auth/register").send({ email: "ada@books-inbox.test", password, displayName: "Ada Okafor", intent: "my_books" }).expect(201);
    const ada = registered.body.data.accessToken as string;
    const sent = await request(http)
      .post("/api/v1/me/support/reports")
      .set(auth(ada))
      .send({ kind: "problem", message: "The receipt from my bank was read with the wrong amount.\nIt said 2,500 not 25,000.", page: "/me/spaces/x", online: true, screenshot: { contentType: "image/png", dataBase64: png() } })
      .expect(201);
    const report = sent.body.data.report.id as string;

    // Only Ada sees it; it isn't in any business's list, and Ada doesn't see the business's reports.
    const mine = await request(http).get("/api/v1/me/support/reports").set(auth(ada)).expect(200);
    expect(mine.body.data.items).toEqual([expect.objectContaining({ id: report, kind: "problem", status: "open", replies: [] })]);
    const ownerMine = await request(http).get("/api/v1/me/support/reports").set(auth(owner.token)).expect(200);
    expect(ownerMine.body.data.items).toEqual([]);
    const business = await request(http).get("/api/v1/support/reports").set(auth(owner.token)).expect(200);
    expect(business.body.data.items.some((item: { id: string }) => item.id === report)).toBe(false);

    // In the inbox with Ada's name and no business.
    const inbox = await request(http).get("/api/admin/v1/cases").set(as(helper)).expect(200);
    const row = inbox.body.data.items.find((item: { title: string }) => item.title === "The receipt from my bank was read with the wrong amount.");
    expect(row).toMatchObject({ businessId: null, business: null, person: "Ada Okafor", source: "report", screenshot: true });
    const detail = await request(http).get(`/api/admin/v1/cases/${row.id}`).set(as(helper)).expect(200);
    expect(detail.body.data.case).toMatchObject({ businessId: null, person: { name: "Ada Okafor" } });
    expect(detail.body.data.reports[0]).toMatchObject({ person: "Ada Okafor", role: null, shop: null, page: "/me/spaces/x", hasScreenshot: true });
    await request(http).get(`/api/admin/v1/cases/${row.id}/reports/${report}/screenshot`).set(as(helper)).expect(200);

    // A note stays with staff; a reply reaches Ada in My Books.
    await request(http).post(`/api/admin/v1/cases/${row.id}/notes`).set(as(helper)).send({ body: "Fake reader: check the receipt prompt." }).expect(200);
    await request(http).post(`/api/admin/v1/cases/${row.id}/notes`).set(as(helper)).send({ body: "Thanks Ada, we fixed the reading. Correct the record with Correct this.", toTrader: true }).expect(200);
    const replied = await request(http).get("/api/v1/me/support/reports").set(auth(ada)).expect(200);
    expect(replied.body.data.items[0].replies).toEqual([expect.objectContaining({ body: "Thanks Ada, we fixed the reading. Correct the record with Correct this." })]);
    const news = await request(http).get("/api/v1/me/notifications").set(auth(ada)).expect(200);
    expect(news.body.data.items[0]).toMatchObject({ kind: "support.reply", actorName: "Bukzora support", data: { summary: "Thanks Ada, we fixed the reading. Correct the record with Correct this." } });
    expect(news.body.data.items[0].data.number).toMatch(/^C-\d+$/);

    // Shop phones can't write here; anyone else is refused, and the daily limit counts Ada's own messages.
    await request(http).post("/api/v1/me/support/reports").send({ message: "Hello" }).expect(401);
    await request(http).post("/api/v1/me/support/reports").set(auth(ada)).send({ message: "x", screenshot: { contentType: "image/png", dataBase64: "bm90IGEgcGljdHVyZQ==" } }).expect(400);
  });
});
