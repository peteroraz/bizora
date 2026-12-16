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
import { SpaceEntitlementsService, dayIn } from "./modules/spaces/space-entitlements.service.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, password, shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const BOOK_LIMITS = { books: 5, records_per_day: 200, records_per_book_per_day: 100, receipt_scans_per_day: 20, voice_records_per_day: 20, confirmation_links_per_month: 30, people_per_shared_book: 5, storage_mb: 500 };

/** ADR-108: My Books and Cooperatives plans, the per-person pilot switch and daily limits. */
describe("ADR-108: plans for books and groups, and the pilot switch", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let ops = "";
  let helper = "";
  let ngozi = { id: "", token: "" };
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const plans = async () => Object.fromEntries((await request(http).get("/api/admin/v1/space-plans").set(as(helper)).expect(200)).body.data.items.map((item: { code: string }) => [item.code, item]));
  const mine = async () => (await request(http).get("/api/v1/spaces").set(auth(ngozi.token)).expect(200)).body.data;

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
    const signedUp = await request(http).post("/api/v1/auth/register").send({ email: "ngozi@plans.test", password, displayName: "Ngozi", intent: "my_books" }).expect(201);
    ngozi = { id: signedUp.body.data.user.id, token: signedUp.body.data.accessToken };
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    for (const [email, roles] of [["money@bizora.test", ["finance"]], ["ops@bizora.test", ["operations"]], ["helper@bizora.test", ["support"]]] as const) {
      await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email, name: email.split("@")[0], roles }).expect(201);
    }
    money = await google.signIn(http, "money@bizora.test", "g-money");
    ops = await google.signIn(http, "ops@bizora.test", "g-ops");
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("starts with free My Books (20 receipt reads and 20 voice records a day) and group plans by members, apart from business plans", async () => {
    const byCode = await plans();
    expect(byCode.books_free).toMatchObject({ product: "my_books", kind: "free", isDefault: true, limits: BOOK_LIMITS, prices: [] });
    expect(Object.values(byCode).filter((plan) => (plan as { product: string }).product === "cooperatives").map((plan) => (plan as { limits: { members: number } }).limits.members)).toEqual(
      expect.arrayContaining([20, 50, 100, 300]),
    );
    const business = (await request(http).get("/api/admin/v1/plans").set(as(helper)).expect(200)).body.data.items.map((item: { code: string }) => item.code);
    expect(business).not.toContain("books_free");
    expect(business).not.toContain("groups_20");
    // A business can never ask for a book or group plan.
    const owner = await shop(http, "owner@plans.test", "Plans Stores");
    const offered = (await request(http).get("/api/v1/plan/options").set(auth(owner.token))).body;
    expect(JSON.stringify(offered)).not.toContain("groups_20");
  });

  it("keeps My Books and Cooperatives off for a person until staff switch them on", async () => {
    expect(await mine()).toMatchObject({ items: [], features: { my_books: false, cooperatives: false }, myBooksPlan: { code: "books_free", limits: BOOK_LIMITS } });
    await request(http).put(`/api/admin/v1/people/${ngozi.id}/features`).set(as(helper)).send({ feature: "my_books", enabled: true, reason: "Pilot" }).expect(403);
    await request(http).put(`/api/admin/v1/people/${ngozi.id}/features`).set(as(ops)).send({ feature: "my_books", enabled: true }).expect(400);
    const on = await request(http).put(`/api/admin/v1/people/${ngozi.id}/features`).set(as(ops)).send({ feature: "my_books", enabled: true, reason: "My Books pilot" }).expect(200);
    expect(on.body.data).toMatchObject({ features: { my_books: true, cooperatives: false }, myBooksPlan: { code: "books_free", chosen: false }, spaces: [] });
    expect((await mine()).features).toEqual({ my_books: true, cooperatives: false });
    const logged = (await client.query("SELECT action, reason FROM admin_audit WHERE action = 'person.feature_changed'")).rows;
    expect(logged).toEqual([{ action: "person.feature_changed", reason: "My Books pilot" }]);
    await request(http).put(`/api/admin/v1/people/${ngozi.id}/features`).set(as(ops)).send({ feature: "my_books", enabled: false, reason: "Paused" }).expect(200);
    expect((await mine()).features.my_books).toBe(false);
  });

  it("lets Finance change limits and prices: groups by the year only, My Books by the month or year", async () => {
    await request(http).patch("/api/admin/v1/space-plans/books_free").set(as(helper)).send({ name: "My Books Free", limits: BOOK_LIMITS, reason: "Try" }).expect(403);
    const changed = await request(http)
      .patch("/api/admin/v1/space-plans/books_free")
      .set(as(money))
      .send({ name: "My Books Free", limits: { ...BOOK_LIMITS, receipt_scans_per_day: 25 }, reason: "More reads for the pilot" })
      .expect(200);
    expect(changed.body.data.items.find((item: { code: string }) => item.code === "books_free").limits.receipt_scans_per_day).toBe(25);
    expect((await mine()).myBooksPlan.limits.receipt_scans_per_day).toBe(25);
    await request(http).patch("/api/admin/v1/space-plans/books_free").set(as(money)).send({ name: "My Books Free", limits: { books: 5 }, reason: "Missing numbers" }).expect(400);
    await request(http).patch("/api/admin/v1/space-plans/books_free").set(as(money)).send({ name: "My Books Free", limits: { ...BOOK_LIMITS, members: 3 }, reason: "Wrong product" }).expect(400);

    await request(http).put("/api/admin/v1/space-plans/groups_20/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "500000" }], reason: "Monthly" }).expect(400);
    const priced = await request(http).put("/api/admin/v1/space-plans/groups_20/prices").set(as(money)).send({ prices: [{ months: 12, priceMinor: "2400000" }], reason: "Launch price" }).expect(200);
    expect(priced.body.data.items.find((item: { code: string }) => item.code === "groups_20").prices).toEqual([{ months: 12, currency: "NGN", priceMinor: "2400000" }]);
    await request(http).put("/api/admin/v1/space-plans/books_free/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "100" }], reason: "Free" }).expect(409);

    const made = await request(http)
      .post("/api/admin/v1/space-plans")
      .set(as(money))
      .send({ code: "books_plus", product: "my_books", name: "My Books Plus", limits: { ...BOOK_LIMITS, books: 20, receipt_scans_per_day: 100 }, reason: "A paid plan for later" })
      .expect(201);
    expect(made.body.data.items.find((item: { code: string }) => item.code === "books_plus")).toMatchObject({ kind: "paid", isDefault: false });
    await request(http).put("/api/admin/v1/space-plans/books_plus/prices").set(as(money)).send({ prices: [{ months: 1, priceMinor: "150000" }, { months: 12, priceMinor: "1500000" }], reason: "Prices" }).expect(200);
    await request(http).post("/api/admin/v1/space-plans").set(as(money)).send({ code: "groups_10", product: "cooperatives", name: "Tiny", limits: { members: 0, collectors: 1, receipt_scans_per_day: 5, statement_links_per_month: 10, storage_mb: 100 }, reason: "No members" }).expect(400);
  });

  it("keeps exactly one default My Books plan and none for groups", async () => {
    await request(http).patch("/api/admin/v1/space-plans/books_free").set(as(money)).send({ name: "My Books Free", limits: BOOK_LIMITS, isDefault: false, reason: "Unset" }).expect(409);
    await request(http).patch("/api/admin/v1/space-plans/groups_50").set(as(money)).send({ name: "Group up to 50 members", limits: { members: 50, collectors: 4, receipt_scans_per_day: 40, statement_links_per_month: 200, storage_mb: 1000 }, isDefault: true, reason: "Should not work" }).expect(409);
    await request(http).patch("/api/admin/v1/space-plans/books_plus").set(as(money)).send({ name: "My Books Plus", limits: { ...BOOK_LIMITS, books: 20 }, isDefault: true, reason: "Switch default" }).expect(200);
    const byCode = await plans();
    expect([byCode.books_free.isDefault, byCode.books_plus.isDefault]).toEqual([false, true]);
    await request(http).patch("/api/admin/v1/space-plans/books_free").set(as(money)).send({ name: "My Books Free", limits: BOOK_LIMITS, isDefault: true, reason: "Back" }).expect(200);
  });

  it("puts one person on another My Books plan, and back on the default", async () => {
    await request(http).put(`/api/admin/v1/people/${ngozi.id}/my-books-plan`).set(as(ops)).send({ planCode: "groups_20", reason: "Wrong product" }).expect(400);
    const chosen = await request(http).put(`/api/admin/v1/people/${ngozi.id}/my-books-plan`).set(as(ops)).send({ planCode: "books_plus", reason: "Heavy user in the pilot" }).expect(200);
    expect(chosen.body.data.myBooksPlan).toEqual({ code: "books_plus", name: "My Books Plus", chosen: true });
    expect((await mine()).myBooksPlan.limits.books).toBe(20);
    await request(http).put(`/api/admin/v1/people/${ngozi.id}/my-books-plan`).set(as(ops)).send({ planCode: null, reason: "Back to free" }).expect(200);
    expect((await mine()).myBooksPlan.code).toBe("books_free");
  });

  it("counts daily limits on the person's own day, and never past the limit", async () => {
    const limits = app.get(SpaceEntitlementsService);
    const lateLagos = new Date("2026-12-16T23:30:00Z"); // 00:30 on 17 Dec in Lagos
    expect(dayIn("Africa/Lagos", lateLagos)).toBe("2026-12-17");
    const use = (now = lateLagos) => limits.consumeDaily({ scope: "user", scopeId: ngozi.id, counter: "receipt_scans_per_day", limit: 3, timeZone: "Africa/Lagos", now });
    expect((await use()).used).toBe(1);
    await use();
    await use();
    await expect(use()).rejects.toMatchObject({ code: "PLAN_LIMIT" });
    expect(await limits.usedToday("user", ngozi.id, "receipt_scans_per_day", "Africa/Lagos", lateLagos)).toBe(3);
    // The day before in Lagos is its own day.
    expect((await use(new Date("2026-12-16T12:00:00Z"))).used).toBe(1);
    await expect(limits.consumeDaily({ scope: "space", scopeId: ngozi.id, counter: "records_per_book_per_day", limit: 0, timeZone: "Africa/Lagos" })).rejects.toMatchObject({ code: "PLAN_LIMIT" });
    // Ten at once with room for five: exactly five get through.
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => limits.consumeDaily({ scope: "user", scopeId: ngozi.id, counter: "voice_records_per_day", limit: 5, timeZone: "Africa/Lagos", now: lateLagos })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(5);
  });

  it("picks the smallest group plan that fits the members", async () => {
    const limits = app.get(SpaceEntitlementsService);
    expect((await limits.groupPlanFor(12))?.code).toBe("groups_20");
    expect((await limits.groupPlanFor(21))?.code).toBe("groups_50");
    expect(await limits.groupPlanFor(301)).toBeNull();
  });
});
