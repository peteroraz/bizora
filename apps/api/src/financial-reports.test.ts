import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, customer, expectBalancedBooks, shop, staff, type Harness, type Shop } from "./test-support.js";

/**
 * Financial reports (ADR-100): profit and loss, what the business owns and owes, money in and out, how long people
 * have owed, and stock value, all from the same books. One small month of trading, with every figure worked out by
 * hand below, so a wrong posting or a wrong report fails here.
 */

let h: Harness;
let owner: Shop;
let rice = "";
let emeka = "";
let today = "";

const key = () => randomUUID();
const get = (path: string, token = owner.token) => request(h.http).get(path).set(auth(token));
const post = (path: string, body: object, token = owner.token) => request(h.http).post(path).set(auth(token)).set("idempotency-key", key()).send(body);
const shift = (days: number) => {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

beforeAll(async () => {
  h = await boot();
  owner = await shop(h.http, "owner@reports.test", "Ada Provisions");
  today = (await get("/api/v1/money/profit").expect(200)).body.data.today as string;
  rice = (await request(h.http).post("/api/v1/products").set(auth(owner.token)).send({ name: "Rice 50kg", baseUnit: "bag", priceMinor: "7500000" }).expect(201)).body.data.product.id as string;
  emeka = await customer(h.http, owner.token, "Emeka Obi", "08031112222");

  // The owner puts in 500,000.00 cash.
  await post("/api/v1/money/movements", { kind: "owner_in", amountMinor: "50000000", note: "Starting money" }).expect(201);
  // 10 bags in on credit from Dangote at 60,000.00 each, to be paid 45 days ago (late).
  await post("/api/v1/stock/receive", { productId: rice, quantity: "10", unit: "bag", totalCostMinor: "60000000", paidFrom: "credit", supplier: "Dangote Distributors", payBy: shift(-45) }).expect(201);
  // 2 bags for cash: 150,000.00.
  await post("/api/v1/sales", { lines: [{ productId: rice, quantity: "2", unit: "bag" }], payments: [{ method: "cash", amountMinor: "15000000" }] }).expect(201);
  // 1 bag on credit to Emeka: 75,000.00, made 40 days late below.
  const credit = await post("/api/v1/sales", { customerId: emeka, lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [], dueDate: "2099-01-31", comment: "Pays at month end" }).expect(201);
  await h.client.query("UPDATE sales SET due_date = $1 WHERE id = $2", [shift(-40), credit.body.data.sale.id]);
  // Rent of 20,000.00 from the drawer.
  const categories = (await get("/api/v1/money/categories").expect(200)).body.data.categories as { id: string; name: string }[];
  const rent = categories.find((category) => category.name === "Rent") ?? categories[0];
  await post("/api/v1/money/expenses", { categoryId: rent?.id, amountMinor: "2000000", paidFrom: "cash", expenseDate: today, payee: "Landlord" }).expect(201);
  // 100,000.00 paid to Dangote from the drawer.
  const dangote = ((await get("/api/v1/suppliers").expect(200)).body.data.items as { id: string; name: string }[]).find((item) => item.name === "Dangote Distributors");
  await post(`/api/v1/suppliers/${dangote?.id}/payments`, { amountMinor: "10000000", paidFrom: "cash", branchId: owner.branchId }).expect(201);
  await expectBalancedBooks(h.client, owner.tenantId);
}, 90_000);

afterAll(async () => h?.close());

describe("profit and loss", () => {
  it("matches Money › Profit exactly, with each running cost and the period before", async () => {
    const pl = (await get("/api/v1/reports/profit-and-loss?period=month").expect(200)).body.data;
    expect(pl.current).toMatchObject({
      revenueMinor: "22500000", // 3 bags × 75,000.00
      costOfSalesMinor: "18000000", // 3 bags × 60,000.00
      grossProfitMinor: "4500000",
      expensesMinor: "2000000",
      profitMinor: "2500000",
      notFromSalesMinor: "0",
    });
    expect(pl.expenses).toEqual([{ name: "Rent", amountMinor: "2000000", previousMinor: "0" }]);
    expect(pl.before.revenueMinor).toBe("0");
    const profit = (await get(`/api/v1/money/profit?from=${pl.from}&to=${pl.to}`).expect(200)).body.data;
    for (const [report, money] of [["revenueMinor", "netSalesMinor"], ["costOfSalesMinor", "costOfSalesMinor"], ["expensesMinor", "expensesMinor"], ["profitMinor", "profitMinor"]] as const) {
      expect(pl.current[report]).toBe(profit[money]);
    }
    await get("/api/v1/reports/profit-and-loss?period=decade").expect(400);
  });
});

describe("what the business owns and owes", () => {
  it("adds every account to one side, and the two sides match", async () => {
    const sheet = (await get("/api/v1/reports/balance-sheet").expect(200)).body.data;
    const line = (list: { key: string; amountMinor: string }[], k: string) => list.find((entry) => entry.key === k)?.amountMinor;
    // Cash: 500,000 + 150,000 − 20,000 − 100,000.
    expect(line(sheet.has, "cash")).toBe("53000000");
    expect(sheet.cashByShop).toEqual([{ name: "Main", amountMinor: "53000000" }]);
    expect(line(sheet.has, "debtors")).toBe("7500000");
    expect(line(sheet.has, "stock")).toBe("42000000"); // 7 bags × 60,000.00
    expect(sheet.totalHasMinor).toBe("102500000");
    expect(line(sheet.owes, "suppliers")).toBe("50000000");
    expect(line(sheet.owners, "ownerPutIn")).toBe("50000000");
    expect(line(sheet.owners, "profitToDate")).toBe("2500000");
    expect(sheet.worthMinor).toBe("52500000");
    expect(sheet.balanced).toBe(true);
    // Before any trading, nothing.
    const before = (await get(`/api/v1/reports/balance-sheet?date=${shift(-400)}`).expect(200)).body.data;
    expect(before.totalHasMinor).toBe("0");
  });
});

describe("money in and out", () => {
  it("starts, adds what came in and took what went out, and ends at the cash and bank held", async () => {
    const flow = (await get("/api/v1/reports/cash-flow?period=month").expect(200)).body.data;
    expect(flow.openingMinor).toBe("0");
    expect(flow.moneyIn).toEqual([
      { kind: "owner", amountMinor: "50000000" },
      { kind: "sales", amountMinor: "15000000" },
    ]);
    expect(flow.moneyOut).toEqual([
      { kind: "suppliers", amountMinor: "10000000" },
      { kind: "expenses", amountMinor: "2000000" },
    ]);
    expect(flow.closingMinor).toBe("53000000");
    expect(BigInt(flow.openingMinor) + BigInt(flow.inMinor) - BigInt(flow.outMinor)).toBe(BigInt(flow.closingMinor));
    expect(flow.months).toBeNull();
    const year = (await get("/api/v1/reports/cash-flow?period=year").expect(200)).body.data;
    expect(year.months).toEqual([{ month: today.slice(0, 7), inMinor: "65000000", outMinor: "12000000", netMinor: "53000000" }]);
  });

  it("shows money moved between the drawer and the bank apart, neither in nor out", async () => {
    await post("/api/v1/money/movements", { kind: "to_bank", amountMinor: "3000000", note: "Banked" }).expect(201);
    const flow = (await get("/api/v1/reports/cash-flow?period=month").expect(200)).body.data;
    expect(flow.movedBetweenOwnMinor).toBe("3000000");
    expect(flow.inMinor).toBe("65000000");
    expect(flow.closingMinor).toBe("53000000");
    const sheet = (await get("/api/v1/reports/balance-sheet").expect(200)).body.data;
    expect(sheet.has.find((entry: { key: string }) => entry.key === "bank")?.amountMinor).toBe("3000000");
    expect(sheet.balanced).toBe(true);
  });
});

describe("how long people have owed", () => {
  it("places customers' and suppliers' debts by how late they are", async () => {
    const ageing = (await get("/api/v1/reports/ageing").expect(200)).body.data;
    expect(ageing.customers.rows).toEqual([expect.objectContaining({ name: "Emeka Obi", days31to60Minor: "7500000", totalMinor: "7500000", lateMinor: "7500000" })]);
    expect(ageing.customers.totals.totalMinor).toBe("7500000");
    // 600,000 bought, 100,000 paid: 500,000 left, 45 days late.
    expect(ageing.suppliers.rows).toEqual([expect.objectContaining({ name: "Dangote Distributors", days31to60Minor: "50000000", totalMinor: "50000000" })]);
  });
});

describe("stock value", () => {
  it("values what is on the shelf at cost and at the selling price", async () => {
    const value = (await get("/api/v1/reports/stock-value").expect(200)).body.data;
    expect(value).toMatchObject({ costMinor: "42000000", sellingMinor: "52500000", marginMinor: "10500000", products: 1, withoutCost: 0, withoutPrice: 0 });
    expect(value.items).toEqual([expect.objectContaining({ name: "Rice 50kg", quantity: "7000", costMinor: "42000000", sellingMinor: "52500000" })]);
  });
});

describe("spreadsheets", () => {
  it("downloads each report as a CSV", async () => {
    const pl = await get("/api/v1/reports/profit-and-loss.csv?period=month").expect(200);
    expect(pl.headers["content-type"]).toContain("text/csv");
    expect(pl.headers["content-disposition"]).toContain("bizora-profit-and-loss-");
    expect(pl.text).toContain("Revenue,225000.00,0.00");
    expect(pl.text).toContain("Running cost: Rent,20000.00,0.00");
    for (const report of ["balance-sheet", "cash-flow", "ageing", "stock-value"]) await get(`/api/v1/reports/${report}.csv`).expect(200);
    await get("/api/v1/reports/trial-balance.csv").expect(404);
  });
});

describe("who sees what", () => {
  it("keeps every report but profit and loss for plans with advanced reports", async () => {
    await h.client.query(`UPDATE plans SET limits = jsonb_set(limits, '{features,advanced_reports}', 'false') WHERE code = 'business'`);
    try {
      expect((await get("/api/v1/reports/access").expect(200)).body.data).toMatchObject({ advanced: false });
      await get("/api/v1/reports/profit-and-loss").expect(200);
      for (const report of ["balance-sheet", "cash-flow", "ageing", "stock-value"]) {
        const refused = await get(`/api/v1/reports/${report}`).expect(402);
        expect(refused.body.error.code).toBe("PLAN_FEATURE");
      }
      await get("/api/v1/reports/balance-sheet.csv").expect(402);
    } finally {
      await h.client.query(`UPDATE plans SET limits = jsonb_set(limits, '{features,advanced_reports}', 'true') WHERE code = 'business'`);
    }
  });

  it("gives someone tied to one shop their shop's figures only, and no whole-business reports", async () => {
    const manager = await staff(h.http, owner, "manager@reports.test", "MANAGER");
    expect((await get("/api/v1/reports/access", manager).expect(200)).body.data).toMatchObject({ advanced: true, wholeBusiness: false, seeSuppliers: false });
    await get("/api/v1/reports/profit-and-loss", manager).expect(200);
    await get("/api/v1/reports/balance-sheet", manager).expect(403);
    await get("/api/v1/reports/cash-flow", manager).expect(403);
    const ageing = (await get("/api/v1/reports/ageing", manager).expect(200)).body.data;
    expect(ageing.suppliers).toBeNull();
    expect(ageing.customers.totals.totalMinor).toBe("7500000");
    await get("/api/v1/reports/stock-value", manager).expect(200);
  });

  it("refuses people who may not see profit", async () => {
    const cashier = await staff(h.http, owner, "cashier@reports.test", "CASHIER");
    for (const report of ["access", "profit-and-loss", "balance-sheet", "ageing"]) await get(`/api/v1/reports/${report}`, cashier).expect(403);
  });
});
