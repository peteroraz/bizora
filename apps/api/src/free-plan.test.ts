import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrationSql } from "./db/sql.js";
import { auth, boot, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

/** ADR-084: the Free plan every new business starts on. */
describe("Free plan (ADR-084)", () => {
  let h: Harness;
  let owner: Shop;

  beforeAll(async () => {
    h = await boot(testEnv({ DEFAULT_PLAN_CODE: undefined, AI_DAILY_CAPTURE_LIMIT: 100 }));
    owner = await shop(h.http, "owner@free.test", "Free Shop");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("is where every new business starts", async () => {
    const plan = await request(h.http).get("/api/v1/plan").set(auth(owner.token)).expect(200);
    expect(plan.body.data.plan).toMatchObject({ code: "free", name: "Free" });
    expect(plan.body.data.limits).toMatchObject({ max_branches: 2, max_staff: 1, max_devices: 1, ai_monthly_credits: 200 });
  });

  it("allows 2 shops, 1 staff besides the owner and 1 shop phone, and says how to get more", async () => {
    await request(h.http).post("/api/v1/branches").set(auth(owner.token)).send({ name: "Second", businessId: owner.businessId }).expect(201);
    const third = await request(h.http).post("/api/v1/branches").set(auth(owner.token)).send({ name: "Third", businessId: owner.businessId }).expect(402);
    expect(third.body.error).toMatchObject({ code: "PLAN_LIMIT", message: "Your plan allows 2 shop(s). To add another, ask Bukzora support to raise your plan." });

    await staff(h.http, owner, "cashier@free.test", "CASHIER");
    const second = await request(h.http).post("/api/v1/invitations").set(auth(owner.token)).send({ email: "two@free.test", role: "CASHIER", businessId: owner.businessId, branchId: owner.branchId }).expect(402);
    expect(second.body.error.message).toContain("1 staff besides the owner");

    await request(h.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Counter" }).expect(201);
    const phone = await request(h.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Back room" }).expect(402);
    expect(phone.body.error.message).toContain("1 shop phone(s)");
  });

  it("gives 200 AI credits a month for photo and voice reads (ADR-120)", async () => {
    const status = await request(h.http).get("/api/v1/captures/status").set(auth(owner.token)).expect(200);
    expect(status.body.data.credits).toMatchObject({ allowance: 200, used: 0, left: 200, state: "ok" });
  });

  it("lets Bukzora raise one business above the plan", async () => {
    await h.client.query(`UPDATE organization_plans SET limit_overrides = '{"max_staff": 3}'::jsonb WHERE tenant_id = $1`, [owner.tenantId]);
    await request(h.http).post("/api/v1/invitations").set(auth(owner.token)).send({ email: "two@free.test", role: "CASHIER", businessId: owner.businessId, branchId: owner.branchId }).expect(201);
  });

  it("moves businesses on the old unlimited Starter plan to Free, keeping what they already have", async () => {
    const older = await shop(h.http, "older@free.test", "Older Shop");
    await h.client.query("UPDATE organization_plans SET plan_code = 'starter' WHERE tenant_id = $1", [older.tenantId]);
    await staff(h.http, older, "one@older.test", "CASHIER");
    await staff(h.http, older, "two@older.test", "CASHIER");

    // The migration, run again as it would on a database that had Starter businesses.
    const migration = (await loadMigrationSql()).find((item) => item.id.startsWith("0062_"));
    expect(migration).toBeDefined();
    await h.client.exec(migration?.sql ?? "");

    const plan = await request(h.http).get("/api/v1/plan").set(auth(older.token)).expect(200);
    expect(plan.body.data.plan.code).toBe("free");
    // Both cashiers stay; a third is refused.
    const members = await h.client.query<{ n: number }>("SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1 AND role <> 'OWNER' AND status = 'ACTIVE'", [older.tenantId]);
    expect(members.rows[0]?.n).toBe(2);
    await request(h.http).post("/api/v1/invitations").set(auth(older.token)).send({ email: "three@older.test", role: "CASHIER", businessId: older.businessId, branchId: older.branchId }).expect(402);
  });
});
