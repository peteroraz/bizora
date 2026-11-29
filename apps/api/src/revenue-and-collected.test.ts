import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, customer, expectBalancedBooks, product, shop, type Harness, type Shop } from "./test-support.js";

/**
 * ADR-075: Revenue is the value of sales made, less discounts and returns. Money collected is what reached the drawer,
 * the bank or POS from customers. A credit sale is revenue today and money collected when the customer pays.
 */
describe("revenue and money collected", () => {
  let harness: Harness;
  let owner: Shop;

  beforeAll(async () => {
    harness = await boot();
    owner = await shop(harness.http, "owner@revenue.test", "Bisi Provisions");
    const rice = await product(harness.http, owner.token, "Rice 5kg", "800000", "50", "bag");
    const emeka = await customer(harness.http, owner.token, "Emeka Obi", "08031234567", true);
    // ₦16,000 cash for 2 bags, with ₦1,000 off: ₦15,000.
    const cash = await request(harness.http)
      .post("/api/v1/sales")
      .set(auth(owner.token))
      .send({ lines: [{ productId: rice, quantity: "2", unit: "bag" }], discountMinor: "100000", payments: [{ method: "cash", amountMinor: "1500000" }] })
      .expect(201);
    // ₦8,000 on credit to Emeka, who pays ₦3,000 later the same day.
    await request(harness.http)
      .post("/api/v1/sales")
      .set(auth(owner.token))
      .send({ customerId: emeka, lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [], dueDate: "2099-12-31", comment: "Pays Friday" })
      .expect(201);
    await request(harness.http).post(`/api/v1/debtors/${emeka}/payments`).set(auth(owner.token)).send({ amountMinor: "300000", method: "transfer" }).expect(201);
    // One bag of the cash sale comes back, refunded in cash: ₦7,500.
    const lineId = cash.body.data.sale.lines[0].id as string;
    await request(harness.http)
      .post(`/api/v1/sales/${cash.body.data.sale.id}/returns`)
      .set(auth(owner.token))
      .send({ lines: [{ saleLineId: lineId, quantity: "1" }], refundMethod: "cash", reason: "Bag was torn" })
      .expect(201);
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  it("gives revenue and money collected on the profit figures, and keeps them apart", async () => {
    const profit = (await request(harness.http).get("/api/v1/money/profit").set(auth(owner.token)).expect(200)).body.data;
    // Revenue: ₦16,000 + ₦8,000 sold, less ₦1,000 off and ₦7,500 returned.
    expect(profit.netSalesMinor).toBe("1550000");
    // Collected: ₦15,000 cash + ₦3,000 paid on credit, less ₦7,500 refunded. The ₦5,000 Emeka still owes is not in it.
    expect(profit.collectedMinor).toBe("1050000");
    expect(profit.days[0].collectedMinor).toBe("1050000");
    await expectBalancedBooks(harness.client, owner.tenantId);
  });

  it("gives today's revenue on the sales summary, less returns", async () => {
    const summary = (await request(harness.http).get("/api/v1/sales/summary").set(auth(owner.token)).expect(200)).body.data;
    expect(summary).toMatchObject({ totalMinor: "2300000", returnsMinor: "750000", revenueMinor: "1550000" });
  });
});
