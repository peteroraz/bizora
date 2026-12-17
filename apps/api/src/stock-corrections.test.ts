import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, customer, expectBalancedBooks, shop, staff, type Harness, type Shop } from "./test-support.js";

/** ADR-110: stock that came in with no cost, correcting the value of stock on hand, and starting stock afresh. */
describe("stock corrections (ADR-110)", () => {
  let h: Harness;
  let owner: Shop;
  let manager = "";
  let sales = "";

  const post = (path: string, body: object, token = owner.token) => request(h.http).post(path).set(auth(token)).set("idempotency-key", randomUUID()).send(body);
  const detail = async (id: string) => (await request(h.http).get(`/api/v1/products/${id}`).set(auth(owner.token)).expect(200)).body.data.product;
  const movements = async (id: string) =>
    (await request(h.http).get(`/api/v1/products/${id}/movements`).set(auth(owner.token)).expect(200)).body.data.items as { type: string; reason: string | null; quantity: string; valueMinor: string; note: string | null }[];
  const capitalLines = async (memo: string) =>
    (
      await h.client.query<{ debit: string; credit: string }>(
        `SELECT coalesce(sum(jl.debit_minor), 0)::text AS debit, coalesce(sum(jl.credit_minor), 0)::text AS credit
           FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
          WHERE je.tenant_id = $1 AND jl.memo = $2`,
        [owner.tenantId, memo],
      )
    ).rows[0]!;
  // Opening stock with no cost given: the Vigofoods Indomie case (16 Dec 2026).
  const indomie = async (name: string, extra: object = {}) =>
    (await post("/api/v1/products", { name, baseUnit: "carton", priceMinor: "1500000", openingQuantity: "50", ...extra }).expect(201)).body.data.product.id as string;

  beforeAll(async () => {
    h = await boot();
    owner = await shop(h.http, "owner@corrections.test", "Vigofoods");
    manager = await staff(h.http, owner, "manager@corrections.test", "MANAGER");
    sales = await staff(h.http, owner, "sales@corrections.test", "SALES");
  });

  afterAll(async () => {
    await h.close();
  });

  it("gives stock that came in with no cost the first real cost, instead of averaging it at nothing", async () => {
    const id = await indomie("Indomie Super pack");
    expect((await detail(id)).stock).toMatchObject({ quantity: "50000", valueMinor: "0", uncosted: "50000" });

    await post("/api/v1/stock/receive", { productId: id, quantity: "50", unit: "carton", totalCostMinor: "75000000", supplier: "Mzaf" }).expect(201);
    // 100 cartons at ₦15,000, not ₦7,500.
    expect((await detail(id)).stock).toMatchObject({ quantity: "100000", valueMinor: "150000000", uncosted: "0" });
    const filled = (await movements(id)).find((movement) => movement.type === "revalued");
    expect(filled).toMatchObject({ reason: "cost_filled", quantity: "0", valueMinor: "75000000" });
    expect(filled?.note).toMatch(/^Cost from /);
    expect(await capitalLines("Cost filled in")).toEqual({ debit: "0", credit: "75000000" });

    // Taking 90 off leaves 10 at ₦15,000 each.
    await post("/api/v1/stock/counts", { productId: id, countedQuantity: "10", unit: "carton", note: "Counted with Chidi" }).expect(201);
    expect((await detail(id)).stock).toMatchObject({ quantity: "10000", valueMinor: "15000000" });
    await expectBalancedBooks(h.client, owner.tenantId);
  });

  it("uses the product's cost price for stock with no cost given, when it has one", async () => {
    const id = await indomie("Maggi star", { defaultCostMinor: "2800000" });
    expect((await detail(id)).stock).toMatchObject({ valueMinor: "140000000", uncosted: "0" });
  });

  it("corrects the value of stock on hand from the cost of one, as its own line, and sets the cost price", async () => {
    const id = await indomie("Knorr cubes");
    await post("/api/v1/stock/receive", { productId: id, quantity: "50", unit: "carton", totalCostMinor: "75000000" }).expect(201);
    await post("/api/v1/stock/counts", { productId: id, countedQuantity: "10", unit: "carton", note: "Counted" }).expect(201);
    await post("/api/v1/stock/revalue", { productId: id, unitCost: "14,500", unit: "carton", reason: "Real cost is 14,500" }, sales).expect(403);
    const corrected = await post("/api/v1/stock/revalue", { productId: id, unitCost: "14,500", unit: "carton", reason: "Real cost is 14,500" }, manager).expect(201);
    expect(corrected.body.data).toMatchObject({ fromMinor: "15000000", toMinor: "14500000", changeMinor: "-500000" });
    const product = await detail(id);
    expect(product.stock).toMatchObject({ quantity: "10000", valueMinor: "14500000" });
    expect(product.defaultCostMinor).toBe("1450000");
    expect((await movements(id))[0]).toMatchObject({ type: "revalued", reason: "corrected", quantity: "0", valueMinor: "-500000", note: "Real cost is 14,500" });
    expect(await capitalLines("Stock value corrected")).toEqual({ debit: "500000", credit: "0" });
    await post("/api/v1/stock/revalue", { productId: id, unitCost: "0", unit: "carton", reason: "Nothing" }).expect(400);
    await expectBalancedBooks(h.client, owner.tenantId);
  });

  it("resets one product in this shop: stock, value and every number go, the name, history and past sales stay", async () => {
    const id = await indomie("Milo sachets", { defaultCostMinor: "1200000", lowStockLevel: "5" });
    await request(h.http).put(`/api/v1/products/${id}/reorder`).set(auth(owner.token)).send({ reorderPoint: "5", targetQuantity: "40" }).expect(200);
    const buyer = await customer(h.http, owner.token, "Ada Buyer", "08031112222");
    const sold = await post("/api/v1/sales", { customerId: buyer, lines: [{ productId: id, quantity: "2", unit: "carton" }], payments: [{ method: "cash", amountMinor: "3000000" }] }).expect(201);
    const before = await detail(id);
    expect(before.stock).toMatchObject({ quantity: "48000", valueMinor: "57600000" });

    await post("/api/v1/stock/reset", { productId: id, reason: "Starting afresh" }, sales).expect(403);
    const reset = await post("/api/v1/stock/reset", { productId: id, reason: "Starting afresh" }, manager).expect(201);
    expect(reset.body.data).toMatchObject({ reset: 1, quantity: "48000", clearedMinor: "57600000" });

    const after = await detail(id);
    expect(after).toMatchObject({ name: "Milo sachets", priceMinor: null, defaultCostMinor: null, lowStockLevel: null });
    expect(after.stock).toMatchObject({ quantity: "0", valueMinor: "0", uncosted: "0" });
    expect((await request(h.http).get(`/api/v1/products/${id}/reorder`).set(auth(owner.token)).expect(200)).body.data.rules ?? []).toEqual([]);
    const history = await movements(id);
    expect(history[0]).toMatchObject({ type: "reset", reason: "reset", quantity: "-48000", valueMinor: "-57600000", note: "Starting afresh" });
    expect(history.map((movement) => movement.type)).toEqual(expect.arrayContaining(["opening", "sold"]));
    const changes = (await request(h.http).get(`/api/v1/products/${id}/changes`).set(auth(owner.token)).expect(200)).body.data.items;
    expect(changes[0]).toMatchObject({ reason: "Stock reset: Starting afresh", changes: { price: ["1500000", null], cost: ["1200000", null] } });
    // The sale is untouched, with its price and cost.
    const sale = (await request(h.http).get(`/api/v1/sales/${sold.body.data.sale.id}`).set(auth(owner.token)).expect(200)).body.data.sale;
    expect(sale.lines[0]).toMatchObject({ unitPriceMinor: "1500000" });
    expect(await capitalLines("Stock reset")).toEqual({ debit: "57600000", credit: "0" });

    // Start afresh: stock in with its real cost.
    await post("/api/v1/stock/receive", { productId: id, quantity: "40", unit: "carton", totalCostMinor: "56000000" }).expect(201);
    expect((await detail(id)).stock).toMatchObject({ quantity: "40000", valueMinor: "56000000" });
    await expectBalancedBooks(h.client, owner.tenantId);
  });

  it("waits for a count in progress, and needs RESET typed to clear the whole shop", async () => {
    const id = await indomie("Viva detergent");
    const counting = await post("/api/v1/stock/counts", { productId: id, countedQuantity: "45", unit: "carton", note: "Half way" }, await staff(h.http, owner, "keeper@corrections.test", "INVENTORY")).expect(201);
    expect(counting.body.data.count.status).toBe("pending");
    expect((await post("/api/v1/stock/reset", { productId: id, reason: "Start again" }).expect(409)).body.error.code).toBe("COUNT_IN_PROGRESS");
    await request(h.http).post(`/api/v1/stock/counts/${counting.body.data.count.id}/reject`).set(auth(owner.token)).send({ note: "Recount" }).expect(200);

    await post("/api/v1/stock/reset-shop", { reason: "Start the shop afresh", confirm: "reset" }).expect(400);
    await post("/api/v1/stock/reset-shop", { reason: "Start the shop afresh", confirm: "RESET" }, sales).expect(403);
    const all = await post("/api/v1/stock/reset-shop", { reason: "Start the shop afresh", confirm: "RESET" }, manager).expect(201);
    expect(all.body.data.reset).toBeGreaterThanOrEqual(5);
    const listed = (await request(h.http).get("/api/v1/products").set(auth(owner.token)).expect(200)).body.data;
    expect(listed.totals).toMatchObject({ costValueMinor: "0", sellingValueMinor: "0", inStock: 0, withoutCost: 0 });
    expect(listed.items.map((item: { name: string }) => item.name)).toEqual(expect.arrayContaining(["Indomie Super pack", "Milo sachets", "Viva detergent"]));
    await expectBalancedBooks(h.client, owner.tenantId);
  });

  it("tells the stock page how many products in stock have no cost", async () => {
    await indomie("Viva soap");
    const totals = (await request(h.http).get("/api/v1/products").set(auth(owner.token)).expect(200)).body.data.totals;
    expect(totals.withoutCost).toBe(1);
    // Someone who cannot see costs is not told about them.
    expect((await request(h.http).get("/api/v1/products").set(auth(sales)).expect(200)).body.data.totals.withoutCost).toBeUndefined();
  });
});
