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
const MESSAGE = "Hello from Bukzora. We will update the app tonight at 11pm; it takes five minutes.";

type Notice = { kind: string; actorName: string | null; data: { summary?: string } };

describe("ADR-102: Bukzora support contacts a business", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let helper = "";
  let finance = "";
  let owner: Shop;
  let other: Shop;
  let manager = "";
  let cashier = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const url = (id: string) => `/api/admin/v1/businesses/${id}`;
  const inbox = async (token: string) => (await request(http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as Notice[];
  const fromBukzora = async (token: string) => (await inbox(token)).filter((item) => item.kind === "bizora.message");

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
    owner = await shop(http, "owner-contact@bizora.test", "Ada Provisions");
    other = await shop(http, "owner-other@bizora.test", "Other Provisions");
    manager = await staff(http, owner, "manager-contact@bizora.test", "MANAGER");
    cashier = await staff(http, owner, "cashier-contact@bizora.test", "CASHIER");
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email: "helper@bizora.test", name: "Helper", roles: ["support"] }).expect(201);
    await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email: "finance@bizora.test", name: "Finance", roles: ["finance"] }).expect(201);
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
    finance = await google.signIn(http, "finance@bizora.test", "g-finance");

    // The numbers the business gave: its own, the shop's (the same number), and the cashier's.
    await client.query("UPDATE organizations SET phone_e164 = '+2348031234567' WHERE id = $1", [owner.tenantId]);
    await client.query("UPDATE branches SET phone_e164 = '+2348031234567' WHERE id = $1", [owner.branchId]);
    await client.query("UPDATE memberships SET phone_e164 = '+2348051112222' WHERE tenant_id = $1 AND role = 'CASHIER'", [owner.tenantId]);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("shows every phone number the business gave, once each, with what it is for", async () => {
    const profile = (await request(http).get(url(owner.tenantId)).set(as(finance)).expect(200)).body.data;
    expect(profile.contacts).toEqual([
      {
        phoneE164: "+2348031234567",
        display: "+234 803 123 4567",
        uses: [
          { what: "business", name: "Ada Provisions" },
          { what: "shop", name: "Main" },
        ],
      },
      { phoneE164: "+2348051112222", display: "+234 805 111 2222", uses: [{ what: "person", name: expect.any(String), role: "CASHIER" }] },
    ]);
    const cashierRow = profile.people.find((person: { role: string }) => person.role === "CASHIER");
    expect(cashierRow.phone).toBe("+2348051112222");
    // Another business's numbers never show.
    const theirs = (await request(http).get(url(other.tenantId)).set(as(finance)).expect(200)).body.data;
    expect(JSON.stringify(theirs.contacts)).not.toContain("2348031234567");
  });

  it("sends a message to the owners only, from Bukzora, and keeps who sent it", async () => {
    const sent = await request(http).post(`${url(owner.tenantId)}/messages`).set(as(helper)).send({ audience: "owners", text: `  ${MESSAGE}  ` }).expect(200);
    expect(sent.body.data.message).toEqual({ audience: "owners", sentTo: 1 });
    expect(await fromBukzora(owner.token)).toEqual([expect.objectContaining({ kind: "bizora.message", actorName: "Bukzora", data: { summary: MESSAGE } })]);
    expect(await fromBukzora(manager)).toEqual([]);
    expect(await fromBukzora(cashier)).toEqual([]);
    expect(await fromBukzora(other.token)).toEqual([]);

    // The Admin portal's history and the business's own audit log both keep it.
    const profile = (await request(http).get(url(owner.tenantId)).set(as(boss)).expect(200)).body.data;
    expect(profile.supportHistory[0]).toMatchObject({ staffEmail: "helper@bizora.test", action: "business.message_sent", reason: MESSAGE });
    const audit = await client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = 'bizora.message_sent'", [owner.tenantId]);
    expect(JSON.parse(audit.rows[0]?.metadata_json ?? "{}")).toMatchObject({ audience: "owners", recipients: 1, staffEmail: "helper@bizora.test" });
  });

  it("reaches owners and managers, or everyone, but never people removed or suspended", async () => {
    const managers = await request(http).post(`${url(owner.tenantId)}/messages`).set(as(boss)).send({ audience: "owners_and_managers", text: "Your plan renews next week." }).expect(200);
    expect(managers.body.data.message.sentTo).toBe(2);
    expect((await fromBukzora(manager)).map((item) => item.data.summary)).toEqual(["Your plan renews next week."]);
    expect(await fromBukzora(cashier)).toEqual([]);

    await client.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND role = 'MANAGER'", [owner.tenantId]);
    const everyone = await request(http).post(`${url(owner.tenantId)}/messages`).set(as(boss)).send({ audience: "everyone", text: "New: Pidgin is in Settings." }).expect(200);
    expect(everyone.body.data.message.sentTo).toBe(2);
    expect((await fromBukzora(cashier)).map((item) => item.data.summary)).toEqual(["New: Pidgin is in Settings."]);
    await client.query("UPDATE memberships SET status = 'ACTIVE' WHERE tenant_id = $1 AND role = 'MANAGER'", [owner.tenantId]);
  });

  it("only support, operations and super admins send, and the message is checked", async () => {
    await request(http).post(`${url(owner.tenantId)}/messages`).set(as(finance)).send({ audience: "owners", text: MESSAGE }).expect(403);
    // The portal's own cross-site protection applies.
    await request(http).post(`${url(owner.tenantId)}/messages`).set("cookie", boss).send({ audience: "owners", text: MESSAGE }).expect(403);
    const short = await request(http).post(`${url(owner.tenantId)}/messages`).set(as(boss)).send({ audience: "owners", text: "hi" }).expect(400);
    expect(short.body.error.code).toBe("VALIDATION_FAILED");
    await request(http).post(`${url(owner.tenantId)}/messages`).set(as(boss)).send({ audience: "staff", text: MESSAGE }).expect(400);
    await request(http).post(`${url(owner.tenantId)}/messages`).set(as(boss)).send({ audience: "owners", text: "x".repeat(501) }).expect(400);
    await request(http).post(`${url("0190aaaa-0000-7000-8000-000000000000")}/messages`).set(as(boss)).send({ audience: "owners", text: MESSAGE }).expect(404);
  });
});
