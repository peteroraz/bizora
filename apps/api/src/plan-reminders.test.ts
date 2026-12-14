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
import { reminderText } from "./modules/plan-reminders/plan-reminder.service.js";
import { amountText } from "./modules/admin/admin-billing-reports.service.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, shop, staff, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const CRON = "cron-secret-for-tests-0123456789-abcdef";

describe("ADR-089: reminders before a plan ends, Ending soon and the payments report", () => {
  let app: INestApplication;
  let client: PGlite;
  let http: Parameters<typeof request>[0];
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let money = "";
  let helper = "";
  const shops: Record<"ending" | "renewed" | "ended" | "stopped", Shop> = {} as never;
  const plans: Record<string, string> = {};
  let cashier = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const run = async () => (await request(http).post("/api/internal/v1/plan-reminders/run").set("x-bizora-cron", CRON).expect(200)).body.data as { due: number; sent: number };
  const notes = async (token: string) => ((await request(http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as { kind: string; data: Record<string, string> }[]).filter((item) => item.kind === "plan.ending" || item.kind === "plan.ended"); // plan.started (ADR-088) is not a reminder.
  /** Moves a plan so that its last day is `days` days from the business's today. */
  const lastDayIn = async (subscriptionId: string, days: number) =>
    client.query("UPDATE subscriptions SET starts_on = (now() AT TIME ZONE 'Africa/Lagos')::date - 20, ends_on = (now() AT TIME ZONE 'Africa/Lagos')::date + $2::int WHERE id = $1", [subscriptionId, days]);
  const give = async (who: Shop, start: "today" | "after_current" = "today") =>
    (await request(http).post(`/api/admin/v1/businesses/${who.tenantId}/subscriptions`).set(as(money)).send({ source: "free_time", planCode: "growth", days: 30, start, reason: "Pilot shop" }).expect(201)).body.data.subscriptionId as string;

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
    shops.ending = await shop(http, "owner@ending.test", "Ada Fabrics");
    shops.renewed = await shop(http, "owner@renewed.test", "Bayo Electronics");
    shops.ended = await shop(http, "owner@ended.test", "Chioma Cosmetics");
    shops.stopped = await shop(http, "owner@stopped.test", "=HYPERLINK(\"x\") Stores");
    cashier = await staff(http, shops.ending, "cashier@ending.test", "CASHIER");
    boss = await google.signIn(http, "boss@bizora.test", "g-boss");
    for (const [email, roles] of [["money@bizora.test", ["finance"]], ["helper@bizora.test", ["support"]]] as const) {
      await request(http).post("/api/admin/v1/staff").set(as(boss)).send({ email, name: email.split("@")[0], roles }).expect(201);
    }
    money = await google.signIn(http, "money@bizora.test", "g-money");
    helper = await google.signIn(http, "helper@bizora.test", "g-helper");
    plans.ending = await give(shops.ending);
    plans.renewed = await give(shops.renewed);
    plans.renewedNext = await give(shops.renewed, "after_current");
    plans.ended = await give(shops.ended);
    plans.stopped = await give(shops.stopped);
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await client?.close();
    await google?.close();
  });

  it("runs only for Cloud Scheduler's secret", async () => {
    await request(http).post("/api/internal/v1/plan-reminders/run").expect(404);
    await request(http).post("/api/internal/v1/plan-reminders/run").set("x-bizora-cron", `${CRON}x`).expect(404);
    await request(http).post("/api/internal/v1/plan-reminders/run").set(auth(shops.ending.token)).expect(404);
  });

  it("reminds owners 7, 3, 1 and 0 days before, once each, in the app and by email", async () => {
    await lastDayIn(plans.ending!, 7);
    await lastDayIn(plans.renewed!, 7);
    await client.query("UPDATE subscriptions SET starts_on = (SELECT ends_on + 1 FROM subscriptions WHERE id = $1), ends_on = (SELECT ends_on + 30 FROM subscriptions WHERE id = $1) WHERE id = $2", [plans.renewed, plans.renewedNext]);
    expect(await run()).toEqual({ due: 1, sent: 1 });
    expect(await run()).toEqual({ due: 0, sent: 0 });
    expect(await notes(shops.ending.token)).toEqual([expect.objectContaining({ kind: "plan.ending", data: expect.objectContaining({ plan: "Growth", days: "7" }) })]);
    expect(await notes(cashier)).toEqual([]);
    // A plan with the next one already waiting is not ending: no reminder, and the owner sees what comes next.
    expect(await notes(shops.renewed.token)).toEqual([]);
    const renewed = (await request(http).get("/api/v1/plan").set(auth(shops.renewed.token)).expect(200)).body.data;
    expect(renewed.next).toMatchObject({ plan: "Growth" });

    for (const days of [5, 3, 1, 0]) {
      await lastDayIn(plans.ending!, days);
      await run();
    }
    expect((await notes(shops.ending.token)).map((item) => item.data.days).sort()).toEqual(["0", "1", "3", "7"]);
    const emails = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM email_deliveries WHERE kind = 'plan_reminder'");
    expect(emails.rows[0]?.n).toBe(4);
  });

  it("tells the owner the day after a plan ended, and shows it for 14 days; not when Bukzora ended it early", async () => {
    await lastDayIn(plans.ended!, -1);
    await request(http).post(`/api/admin/v1/businesses/${shops.stopped.tenantId}/subscriptions/${plans.stopped}/end`).set(as(money)).send({ reason: "Owner asked to stop" }).expect(200);
    const result = await run();
    expect(result.sent).toBe(1);
    expect(await notes(shops.ended.token)).toEqual([expect.objectContaining({ kind: "plan.ended", data: expect.objectContaining({ plan: "Growth" }) })]);
    expect(await notes(shops.stopped.token)).toEqual([]);
    const summary = (await request(http).get("/api/v1/plan").set(auth(shops.ended.token)).expect(200)).body.data;
    expect(summary.plan.code).toBe("free");
    expect(summary.ended).toMatchObject({ plan: "Growth", endedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    await lastDayIn(plans.ended!, -20);
    expect((await request(http).get("/api/v1/plan").set(auth(shops.ended.token)).expect(200)).body.data.ended).toBeNull();
  });

  it("says plainly what happens, by email", () => {
    expect(reminderText("Growth", "2027-01-04", 3)).toMatchObject({ subject: "Your Bukzora Growth plan ends in 3 days", title: "Your Growth plan ends in 3 days, on 4 Jan 2027" });
    expect(reminderText("Growth", "2027-01-04", 0).subject).toBe("Your Bukzora Growth plan ends today");
    expect(reminderText("Growth", "2027-01-04", -1).paragraphs[0]).toContain("back on the Free plan");
  });

  it("lists plans ending soon and recently ended for Finance", async () => {
    await lastDayIn(plans.ending!, 5);
    await lastDayIn(plans.ended!, -3);
    await request(http).get("/api/admin/v1/billing/ending-soon").set(as(helper)).expect(403);
    const soon = (await request(http).get("/api/admin/v1/billing/ending-soon?days=14").set(as(money)).expect(200)).body.data;
    expect(soon.ending.map((row: { business: string; daysLeft: number }) => `${row.business}:${row.daysLeft}`)).toEqual(["Ada Fabrics:5"]);
    expect(soon.ended.map((row: { business: string }) => row.business).sort()).toEqual(["=HYPERLINK(\"x\") Stores", "Chioma Cosmetics"]);
  });

  it("totals payments by month, lists void ones apart, and downloads them as a safe spreadsheet", async () => {
    const pay = async (who: Shop, amountMinor: string, paidOn: string) =>
      (await request(http).post(`/api/admin/v1/businesses/${who.tenantId}/payments`).set(as(money)).send({ amountMinor, method: "transfer", reference: "GTB", paidOn }).expect(201)).body.data.paymentId as string;
    const thisMonth = (await client.query<{ m: string }>("SELECT to_char(now(), 'YYYY-MM') AS m")).rows[0]!.m;
    const lastMonth = (await client.query<{ m: string }>("SELECT to_char(now() - interval '1 month', 'YYYY-MM') AS m")).rows[0]!.m;
    await pay(shops.ending, "1500000", `${thisMonth}-01`);
    await pay(shops.stopped, "4000000", `${thisMonth}-01`);
    await pay(shops.renewed, "1500000", `${lastMonth}-15`);
    const wrong = await pay(shops.ended, "999", `${thisMonth}-01`);
    await request(http).post(`/api/admin/v1/businesses/${shops.ended.tenantId}/payments/${wrong}/void`).set(as(money)).send({ reason: "Wrong business" }).expect(200);

    await request(http).get("/api/admin/v1/billing/payments").set(as(helper)).expect(403);
    await request(http).get("/api/admin/v1/billing/payments?from=2026-13&to=2026-12").set(as(money)).expect(400);
    await request(http).get("/api/admin/v1/billing/payments?from=2020-01&to=2026-12").set(as(money)).expect(400);
    const report = (await request(http).get(`/api/admin/v1/billing/payments?from=${lastMonth}&to=${thisMonth}`).set(as(money)).expect(200)).body.data;
    expect(report.months).toEqual([
      { month: thisMonth, count: 2, totalMinor: "5500000", voided: 1 },
      { month: lastMonth, count: 1, totalMinor: "1500000", voided: 0 },
    ]);
    expect(report.totalMinor).toBe("7000000");
    expect(report.items).toHaveLength(4);
    expect(report.items.find((item: { voided: boolean }) => item.voided)).toMatchObject({ voidReason: "Wrong business", amountMinor: "999" });

    const file = await request(http).get(`/api/admin/v1/billing/payments.csv?from=${lastMonth}&to=${thisMonth}`).set(as(money)).expect(200);
    expect(file.headers["content-type"]).toContain("text/csv");
    expect(file.headers["content-disposition"]).toContain(`bizora-payments-${lastMonth}-to-${thisMonth}.csv`);
    const lines = file.text.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("receipt,paid_on,business,amount,currency,method,reference,plan,recorded_by,void,void_reason");
    expect(lines).toHaveLength(5);
    expect(file.text).toContain(`"'=HYPERLINK(""x"") Stores"`);
    expect(file.text).toContain(",40000.00,NGN,transfer,GTB,");
    const logged = await client.query("SELECT 1 FROM admin_audit WHERE action = 'billing.payments_exported'");
    expect(logged.rows).toHaveLength(1);
    expect(amountText("5")).toBe("0.05");
  });
});
