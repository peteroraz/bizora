import "reflect-metadata";
import { PGlite } from "@electric-sql/pglite";
import type { AppEnv } from "@bizora/config/env";
import type { INestApplication } from "@nestjs/common";
import { drizzle } from "drizzle-orm/pglite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "./bootstrap.js";
import { worthKeeping } from "./common/error-log.js";
import { schema } from "./db/schema.js";
import { loadMigrationSql } from "./db/sql.js";
import { createLogger } from "./logging.js";
import { AdminSupportToolsService } from "./modules/admin/admin-support-tools.service.js";
import { RecordedEmail } from "./modules/email/recorded-email.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, customer, product, shop, staff, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";

describe("ADR-086: tools for Bukzora support", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let watcher = "";
  let owner: Shop;
  let quiet: Shop;
  let stuck: Shop;
  let cashier = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  /** Error answers are kept without waiting for the write; give it a moment. */
  const kept = async (code: string) => {
    for (let tries = 0; tries < 50; tries += 1) {
      const rows = (await client.query("SELECT * FROM error_events WHERE code = $1", [code])).rows;
      if (rows.length > 0) return rows;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return [];
  };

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
      EMAIL_API_KEY: "re_test_key",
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
    owner = await shop(http, "owner@tools.test", "Ngozi Foods");
    quiet = await shop(http, "owner@quiet.test", "Quiet Stores");
    stuck = await shop(http, "owner@stuck.test", "Stuck Stores");
    cashier = await staff(http, owner, "cashier@tools.test", "CASHIER");
    await client.query("UPDATE organizations SET phone_e164 = '+2348035551234' WHERE id = $1", [owner.tenantId]);
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email: "watcher@bizora.test", name: "Watcher", roles: ["viewer"] }).expect(201);
    watcher = await google.signIn(http, "watcher@bizora.test", "g-watcher");
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("keeps refusals and faults under the code people see, but not everyday noise", async () => {
    expect(worthKeeping({ status: 401, method: "POST" })).toBe(false);
    expect(worthKeeping({ status: 404, method: "GET" })).toBe(false);
    expect(worthKeeping({ status: 404, method: "POST" })).toBe(true);
    expect(worthKeeping({ status: 403, method: "GET" })).toBe(true);

    const refused = await request(http).post("/api/v1/products").set(auth(cashier)).set("x-correlation-id", "c0ffee00-1111-4111-8111-111111111111").send({ name: "Rice" }).expect(403);
    expect(refused.body.error.correlationId).toBe("c0ffee00-1111-4111-8111-111111111111");
    const [row] = await kept("c0ffee00");
    expect(row).toMatchObject({ status: 403, method: "POST", path: "/api/v1/products", tenant_id: owner.tenantId, error_code: expect.any(String) });
    expect(String(row?.message)).toMatch(/permission/i);

    await request(http).get("/api/v1/products/00000000-0000-4000-8000-000000000000").set(auth(owner.token)).set("x-correlation-id", "deadbeef-0000-4000-8000-000000000000").expect(404);
    await request(http).get("/api/v1/products").set("x-correlation-id", "badc0de0-0000-4000-8000-000000000000").expect(401);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await client.query("SELECT 1 FROM error_events WHERE code IN ('deadbeef', 'badc0de0')")).rows).toHaveLength(0);
  });

  it("finds what a support code, a sale number or a local phone number points to", async () => {
    const found = await request(http).get("/api/admin/v1/lookup?q=C0FFEE00").set(as(watcher)).expect(200);
    expect(found.body.data.errors[0]).toMatchObject({ status: 403, business: "Ngozi Foods", person: "cashier@tools.test", action: "POST /api/v1/products" });

    const rice = await product(http, owner.token, "Rice 50kg", "7500000", "10", "bag");
    await request(http).post("/api/v1/sales").set(auth(owner.token)).send({ lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "7500000" }] }).expect(201);
    const [sale] = (await client.query<{ sale_number: string }>("SELECT sale_number FROM sales WHERE tenant_id = $1 AND sale_number IS NOT NULL LIMIT 1", [owner.tenantId])).rows;
    const number = sale?.sale_number ?? "";
    const bySale = await request(http).get(`/api/admin/v1/lookup?q=${encodeURIComponent(number.toLowerCase())}`).set(as(watcher)).expect(200);
    expect(bySale.body.data.sales).toContainEqual({ businessId: owner.tenantId, business: "Ngozi Foods" });

    const byPhone = await request(http).get("/api/admin/v1/businesses?q=0803%20555%201234").set(as(watcher)).expect(200);
    expect(byPhone.body.data.map((row: { id: string }) => row.id)).toContain(owner.tenantId);
  });

  it("tells a business's story without its money or customers", async () => {
    await customer(http, owner.token, "Ada Customer", "08031112222");
    await client.query(
      "INSERT INTO error_events (id, code, correlation_id, status, error_code, message, method, path, tenant_id) VALUES (gen_random_uuid(), 'f00dfeed', 'f00dfeed-x', 500, 'INTERNAL_ERROR', 'Something went wrong', 'POST', '/api/v1/sales', $1)",
      [owner.tenantId],
    );
    await request(http).post("/api/v1/support/reports").set(auth(cashier)).send({ message: "The printer stopped working" }).expect(201);
    await request(http).put(`/api/admin/v1/businesses/${owner.tenantId}/limits`).set(as(boss)).send({ max_branches: null, max_staff: 5, max_devices: null, ai_monthly_credits: null, reason: "Raised for UAT shop" }).expect(200);
    const story = await request(http).get(`/api/admin/v1/businesses/${owner.tenantId}/timeline`).set(as(watcher)).expect(200);
    const kinds = story.body.data.items.map((item: { kind: string }) => item.kind);
    expect(kinds).toEqual(expect.arrayContaining(["signed_up", "account.onboarding.completed", "first_product", "first_sale", "server_errors", "bizora.business.limits_changed", "case_reported"]));
    expect(story.body.data.items.find((item: { kind: string }) => item.kind === "case_reported").detail).toMatch(/^C-\d+ · The printer stopped working$/);
    expect(story.body.data.items.find((item: { kind: string }) => item.kind === "server_errors")).toMatchObject({ count: 1, detail: "f00dfeed" });
    expect(kinds.some((kind: string) => kind.includes("customer") || kind.includes("sale.created"))).toBe(false);
    expect(JSON.stringify(story.body.data)).not.toContain("7500000");
    expect(JSON.stringify(story.body.data)).not.toContain("Ada Customer");
  });

  it("lists businesses that need attention, worst first, leaving sample businesses out", async () => {
    // Quiet: sold, then nothing for 5 days. Stuck: signed up 4 days ago, never finished setup.
    const rice = await product(http, quiet.token, "Beans", "500000", "10", "bag");
    await request(http).post("/api/v1/sales").set(auth(quiet.token)).send({ lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "500000" }] }).expect(201);
    await client.query("UPDATE sales SET created_at = now() - interval '5 days' WHERE tenant_id = $1", [quiet.tenantId]);
    await client.query("UPDATE organizations SET onboarding_completed_at = NULL, created_at = now() - interval '4 days' WHERE id = $1", [stuck.tenantId]);
    for (let n = 0; n < 3; n += 1) await client.query("INSERT INTO pilot_events (id, tenant_id, event, detail) VALUES (gen_random_uuid(), $1, 'sync.rejected', 'PRICE_CHANGED')", [owner.tenantId]);
    await client.query("INSERT INTO email_deliveries (id, to_address, kind, subject, status) VALUES (gen_random_uuid(), 'owner@quiet.test', 'invitation', 'x', 'failed')");
    const sample = await shop(http, "owner@sample.test", "Sample Stores");
    await client.query("UPDATE organizations SET is_sample = true, onboarding_completed_at = NULL, created_at = now() - interval '4 days' WHERE id = $1", [sample.tenantId]);

    const list = await request(http).get("/api/admin/v1/attention").set(as(watcher)).expect(200);
    const byName = Object.fromEntries(list.body.data.items.map((item: { name: string; reasons: { reason: string }[] }) => [item.name, item.reasons.map((reason) => reason.reason)]));
    expect(byName["Ngozi Foods"]).toEqual(["sync_refused"]);
    expect(byName["Quiet Stores"]).toEqual(["email_failed", "gone_quiet"]);
    expect(byName["Stuck Stores"]).toEqual(["setup_stuck"]);
    expect(byName["Sample Stores"]).toBeUndefined();
    expect(list.body.data.items[0].name).toBe("Ngozi Foods");
    expect(list.body.data.items.find((item: { name: string }) => item.name === "Ngozi Foods")).toMatchObject({ phone: "+2348035551234", owner: "Ngozi Foods Owner" });
  });

  it("shows the emails a person was sent and asks the provider whether one arrived", async () => {
    const tools = app.get(AdminSupportToolsService);
    tools.fetcher = vi.fn(async () => new Response(JSON.stringify({ id: "re_123", last_event: "bounced" }), { status: 200 }));
    const [user] = (await client.query<{ id: string }>("SELECT id FROM users WHERE email = 'cashier@tools.test'")).rows;
    const listed = await request(http).get(`/api/admin/v1/people/${user?.id}/emails`).set(as(watcher)).expect(200);
    expect(listed.body.data.items[0]).toMatchObject({ kind: "invitation", status: "logged", canCheck: false });
    await client.query("INSERT INTO email_deliveries (id, to_address, kind, subject, status, provider_id) VALUES ('11111111-2222-4333-8444-555555555555', 'Cashier@Tools.test', 'password_reset', 'Reset', 'sent', 're_123')");
    const status = await request(http).get(`/api/admin/v1/people/${user?.id}/emails/11111111-2222-4333-8444-555555555555/status`).set(as(watcher)).expect(200);
    expect(status.body.data.status).toBe("bounced");
    expect(tools.fetcher).toHaveBeenCalledWith("https://api.resend.com/emails/re_123", expect.objectContaining({ headers: { authorization: "Bearer re_test_key" } }));
    // Someone else's email is not reachable through this person.
    const [ownerUser] = (await client.query<{ id: string }>("SELECT id FROM users WHERE email = 'owner@tools.test'")).rows;
    await request(http).get(`/api/admin/v1/people/${ownerUser?.id}/emails/11111111-2222-4333-8444-555555555555/status`).set(as(watcher)).expect(404);
  });

  it("notes a failed send and still fails it", async () => {
    const writes: unknown[] = [];
    const db = { insert: () => ({ values: (row: unknown) => (writes.push(row), { then: (fn: () => Promise<void>) => ({ catch: () => fn() }) }) }) };
    // random () => 1: the occasional tidy-up of old email rows (1 send in 200) never runs against this fake database.
    const email = new RecordedEmail({ send: async () => Promise.reject(new Error("down")) }, db as never, { warn: () => undefined }, () => 1);
    await expect(email.send({ to: "a@b.test", subject: "Hi", html: "", text: "", kind: "receipt" })).rejects.toThrow("down");
    expect(writes[0]).toMatchObject({ toAddress: "a@b.test", kind: "receipt", status: "failed", providerId: null });
  });
});
