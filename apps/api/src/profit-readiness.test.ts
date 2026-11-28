import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, product, shop, staff, type Harness, type Shop } from "./test-support.js";

/**
 * ADR-075: profit is called estimated profit, and shown, only when the figures are complete: every item sold has a
 * cost or an estimate, each shop that traded has confirmed its expenses, and nothing is waiting.
 */
describe("profit readiness", () => {
  let harness: Harness;
  let owner: Shop;
  let rice: string;
  let today: string;

  beforeAll(async () => {
    harness = await boot();
    owner = await shop(harness.http, "owner@ready.test", "Bisi Provisions");
    // Sold at ₦8,000 a bag; the helper records a cost of ₦6,400.
    rice = await product(harness.http, owner.token, "Rice 5kg", "800000", "20", "bag");
    today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  const profit = async (token = owner.token) => (await request(harness.http).get("/api/v1/money/profit").set(auth(token)).expect(200)).body.data;
  const confirm = (body: Record<string, unknown>, token = owner.token) => request(harness.http).post("/api/v1/money/expense-confirmations").set(auth(token)).send(body);
  const sell = (lines: unknown[], amountMinor: string) =>
    request(harness.http).post("/api/v1/sales").set(auth(owner.token)).send({ lines, payments: [{ method: "cash", amountMinor }] }).expect(201);
  const expense = async (amountMinor: string, token = owner.token) => {
    const categories = (await request(harness.http).get("/api/v1/money/categories").set(auth(token)).expect(200)).body.data.categories as { id: string }[];
    return request(harness.http)
      .post("/api/v1/money/expenses")
      .set(auth(token))
      .send({ categoryId: categories[0]?.id, amountMinor, paidFrom: "cash", expenseDate: today })
      .expect(201);
  };

  it("is not ready until today's expenses are confirmed, even when every cost is known", async () => {
    await sell([{ productId: rice, quantity: "2", unit: "bag" }], "1600000");
    const view = await profit();
    expect(view.profitMinor).toBe("320000");
    expect(view.readiness).toMatchObject({
      ready: false,
      missingCostItems: 0,
      expensesNotConfirmed: [{ name: "Main", days: [today] }],
      expensesWaiting: 0,
      offlineProblems: 0,
      canConfirm: true,
      estimatedProfitMinor: null,
    });
    expect(view.days[0]).toMatchObject({ date: today, ready: false, estimatedProfitMinor: null });
  });

  it("is ready once the owner says there were no expenses today", async () => {
    const confirmed = await confirm({ period: "day", date: today }).expect(201);
    expect(confirmed.body.data).toMatchObject({ period: "day", from: today, to: today, shops: 1 });
    const view = await profit();
    expect(view.readiness).toMatchObject({ ready: true, expensesNotConfirmed: [], estimatedProfitMinor: "320000" });
    expect(view.days[0]).toMatchObject({ ready: true, estimatedProfitMinor: "320000" });
    // Confirming again changes nothing.
    await confirm({ period: "day", date: today }).expect(201);
    const rows = await harness.client.query("SELECT 1 FROM expense_confirmations WHERE tenant_id = $1 AND undone_at IS NULL", [owner.tenantId]);
    expect(rows.rows).toHaveLength(1);
  });

  it("undoes the confirmation when an expense is recorded for that day, and records why", async () => {
    const recorded = await expense("150000");
    const view = await profit();
    expect(view.readiness).toMatchObject({ ready: false, estimatedProfitMinor: null });
    const undone = await harness.client.query<{ undone_by_expense_id: string }>(
      "SELECT undone_by_expense_id FROM expense_confirmations WHERE tenant_id = $1 AND undone_at IS NOT NULL",
      [owner.tenantId],
    );
    expect(undone.rows).toEqual([{ undone_by_expense_id: recorded.body.data.expense.id }]);
    const audit = await harness.client.query("SELECT 1 FROM audit_events WHERE tenant_id = $1 AND action = 'expenses.confirmation_undone'", [owner.tenantId]);
    expect(audit.rows).toHaveLength(1);

    // "That's all today's expenses": ready again, with the expense in.
    await confirm({ period: "day", date: today }).expect(201);
    const after = await profit();
    expect(after.readiness).toMatchObject({ ready: true, estimatedProfitMinor: "170000" });
    const latest = await harness.client.query<{ had_expenses: boolean }>("SELECT had_expenses FROM expense_confirmations WHERE tenant_id = $1 AND undone_at IS NULL", [owner.tenantId]);
    expect(latest.rows).toEqual([{ had_expenses: true }]);
  });

  it("is not ready while an item sold has no cost, and is again once it has an estimate", async () => {
    await sell([{ description: "Pepper soup", quantity: "1", unit: "bowl", unitPriceMinor: "1000000", saved: true }], "1000000");
    expect((await profit()).readiness).toMatchObject({ ready: false, missingCostItems: 1, expensesNotConfirmed: [] });
    const items = (await request(harness.http).get("/api/v1/saved-items").set(auth(owner.token)).expect(200)).body.data.items as { id: string; name: string }[];
    const soup = items.find((item) => item.name === "Pepper soup");
    await request(harness.http)
      .post(`/api/v1/saved-items/${soup?.id}/cost-estimate`)
      .set(auth(owner.token))
      .send({ estimatedCostMinor: "400000", periodStart: "2020-01-01", periodEnd: "2099-12-31", reason: "About 4,000 naira a bowl" })
      .expect(200);
    const view = await profit();
    // Books: ₦3,200 on rice + ₦10,000 soup with no cost − ₦1,500 expense = ₦11,700. Estimated: soup cost ₦4,000 → ₦7,700.
    expect(view.profitMinor).toBe("1170000");
    expect(view.readiness).toMatchObject({ ready: true, missingCostItems: 0, estimatedProfitMinor: "770000" });
  });

  it("is not ready while an expense waits for approval", async () => {
    const manager = await staff(harness.http, owner, "manager@ready.test", "MANAGER");
    await expense("50000", manager);
    const view = await profit();
    expect(view.readiness).toMatchObject({ ready: false, expensesWaiting: 1 });
  });

  it("confirms a whole month up to today, and refuses a day still to come", async () => {
    const other = await shop(harness.http, "month@ready.test", "Ada Stores");
    const beans = await product(harness.http, other.token, "Beans 1kg", "200000", "10", "bag");
    await request(harness.http).post("/api/v1/sales").set(auth(other.token)).send({ lines: [{ productId: beans, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "200000" }] }).expect(201);
    const month = await confirm({ period: "month", date: today }, other.token).expect(201);
    expect(month.body.data).toMatchObject({ period: "month", from: `${today.slice(0, 7)}-01`, to: today });
    expect((await profit(other.token)).readiness).toMatchObject({ ready: true, estimatedProfitMinor: "40000" });
    const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await confirm({ period: "day", date: tomorrow }, other.token).expect(400)).body.error.message).toBe("You can confirm today or a day before, not a day still to come.");
  });

  it("does not let a cashier confirm expenses", async () => {
    const cashier = await staff(harness.http, owner, "cashier@ready.test", "CASHIER");
    await confirm({ period: "day", date: today }, cashier).expect(403);
  });
});
