import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, expectBalancedBooks, product, shop, staff, type Harness, type Shop } from "./test-support.js";

/** ADR-090: deliveries and counts add goods that are not in your products yet; every stock list offers a similar name. */
describe("deliveries and stock lists with names not in your products", () => {
  let harness: Harness;
  let owner: Shop;
  let store = "";
  let riceId = "";

  beforeAll(async () => {
    harness = await boot();
    owner = await shop(harness.http, "owner@newstock.test", "Mama Chi Provisions");
    riceId = await product(harness.http, owner.token, "Rice 50kg", "7800000", "10", "bag");
    store = await staff(harness.http, owner, "store@newstock.test", "INVENTORY");
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  const post = (path: string, token: string, body: Record<string, unknown>) => request(harness.http).post(`/api/v1/imports/${path}`).set(auth(token)).send(body).expect(200);
  const productNamed = async (name: string) =>
    (
      await harness.client.query<{ id: string; price_minor: string | null; track_stock: boolean; base_unit: string }>(
        "SELECT id, price_minor::text AS price_minor, track_stock, base_unit FROM products WHERE tenant_id = $1 AND name = $2 AND archived_at IS NULL",
        [owner.tenantId, name],
      )
    ).rows[0];
  const onHand = async (productId: string) =>
    (await harness.client.query<{ quantity: string }>("SELECT quantity::text AS quantity FROM stock_balances WHERE tenant_id = $1 AND product_id = $2", [owner.tenantId, productId])).rows[0]?.quantity ?? "0";

  const delivery = [
    { product: "Semovita 10kg", quantity: "4", unit: "bag", cost: "38000", supplier: "Golden Foods", paid: "owed", ref: "INV-7" },
    { product: "Rice 50 kg", quantity: "2", unit: "bag", cost: "144000", supplier: "Golden Foods", paid: "owed", ref: "INV-7" },
    { product: "semovita 10kg.", quantity: "2", unit: "bag", cost: "19000", supplier: "Golden Foods", paid: "owed", ref: "INV-7" },
  ];

  it("suggests a new product for an unknown name, and the existing product for a similar one", async () => {
    const checked = await post("stock-in", owner.token, { rows: delivery });
    expect(checked.body.data.totals).toEqual({ create: 3, update: 0, error: 0 });
    expect(checked.body.data.canAddItems).toBe(true);
    expect(checked.body.data.newItems).toEqual([
      { name: "Semovita 10kg", as: "product", suggested: "product", unit: "bag", quantity: "6", unitCostMinor: "950000", rows: [1, 3], similar: null },
      { name: "Rice 50 kg", as: "similar", suggested: "similar", unit: "bag", quantity: "2", unitCostMinor: "7200000", rows: [2], similar: "Rice 50kg" },
    ]);
    expect(checked.body.data.results[0].message).toBe("New product Semovita 10kg: 4 bag received, owed to the supplier.");
    expect(checked.body.data.results[1].message).toBe("2 bag of Rice 50kg received, owed to the supplier.");
    expect(await productNamed("Semovita 10kg")).toBeUndefined();
  });

  it("adds nothing on a save that did not name the new products", async () => {
    const saved = await post("stock-in", owner.token, { rows: delivery, dryRun: false });
    expect(saved.body.data.committed).toBe(false);
    expect(saved.body.data.results[0].errors[0].message).toBe('"Semovita 10kg" is not in your products. Add it as a new product, or fix the name.');
    expect(await productNamed("Semovita 10kg")).toBeUndefined();
    expect(await onHand(riceId)).toBe("10000");
  });

  it("adds the chosen product with its selling price and brings the delivery in, with the similar name as the existing product", async () => {
    const saved = await post("stock-in", owner.token, {
      rows: delivery,
      newItems: [
        { name: "Semovita 10kg", as: "product", priceMinor: "1100000" },
        { name: "Rice 50 kg", as: "similar" },
      ],
      dryRun: false,
    });
    expect(saved.body.data.committed).toBe(true);
    const semovita = await productNamed("Semovita 10kg");
    expect(semovita).toMatchObject({ price_minor: "1100000", track_stock: true, base_unit: "bag" });
    expect(await onHand(semovita!.id)).toBe("6000");
    expect(await onHand(riceId)).toBe("12000");
    const owed = await harness.client.query<{ kind: string; total: string }>("SELECT kind, SUM(amount_minor)::text AS total FROM supplier_entries WHERE tenant_id = $1 GROUP BY kind", [owner.tenantId]);
    expect(owed.rows).toEqual([{ kind: "purchase", total: "20100000" }]);
    await expectBalancedBooks(harness.client, owner.tenantId);
  });

  it("keeps a new product in the unit of its first row", async () => {
    const checked = await post("stock-in", owner.token, {
      rows: [
        { product: "Peak Milk 400g", quantity: "2", unit: "carton", cost: "", supplier: "", paid: "owed", ref: "" },
        { product: "Peak Milk 400g", quantity: "6", unit: "tin", cost: "", supplier: "", paid: "owed", ref: "" },
      ],
    });
    expect(checked.body.data.results[1].errors[0]).toEqual({ field: "unit", message: "Peak Milk 400g is in carton in an earlier row. Use carton here too." });
  });

  it("does not let a store keeper add products, but still offers the similar name", async () => {
    const checked = await post("stock-in", store, {
      rows: [
        { product: "Dettol 500ml", quantity: "3", unit: "bottle", cost: "", supplier: "", paid: "owed", ref: "" },
        { product: "Rice-50kg", quantity: "1", unit: "bag", cost: "", supplier: "", paid: "owed", ref: "" },
      ],
      newItems: [{ name: "Dettol 500ml", as: "product" }],
    });
    expect(checked.body.data.canAddItems).toBe(false);
    expect(checked.body.data.newItems.map((item: { name: string; as: string }) => [item.name, item.as])).toEqual([
      ["Dettol 500ml", "fix"],
      ["Rice-50kg", "similar"],
    ]);
    expect(checked.body.data.results[0].errors[0].message).toBe('"Dettol 500ml" is not in your products. Ask a manager to add it, or fix the name.');
    expect(checked.body.data.results[1].status).toBe("create");
    const saved = await post("stock-in", store, { rows: [{ product: "Dettol 500ml", quantity: "3", unit: "bottle", cost: "", supplier: "", paid: "owed", ref: "" }], newItems: [{ name: "Dettol 500ml", as: "product" }], dryRun: false });
    expect(saved.body.data.committed).toBe(false);
    expect(await productNamed("Dettol 500ml")).toBeUndefined();
  });

  it("adds counted goods as new products with what was counted as their stock, and counts the rest as before", async () => {
    const rows = [
      { product: "Golden Penny Spaghetti", counted: "24", unit: "carton", note: "" },
      { product: "Rice 50kg", counted: "12", unit: "", note: "Morning count" },
    ];
    const checked = await post("stock-count", owner.token, { rows });
    expect(checked.body.data.totals.error).toBe(0);
    expect(checked.body.data.results[0].message).toBe("New product Golden Penny Spaghetti: 24 carton on the shelf in Main.");
    const saved = await post("stock-count", owner.token, { rows, newItems: [{ name: "Golden Penny Spaghetti", as: "product" }], dryRun: false });
    expect(saved.body.data.committed).toBe(true);
    const spaghetti = await productNamed("Golden Penny Spaghetti");
    expect(spaghetti).toMatchObject({ track_stock: true, base_unit: "carton", price_minor: null });
    expect(await onHand(spaghetti!.id)).toBe("24000");
    await expectBalancedBooks(harness.client, owner.tenantId);
  });

  it("counts a new product in one row only", async () => {
    const checked = await post("stock-count", owner.token, {
      rows: [
        { product: "Indomie Chicken", counted: "5", unit: "carton", note: "" },
        { product: "indomie chicken", counted: "2", unit: "carton", note: "" },
      ],
    });
    expect(checked.body.data.results[1].errors[0].message).toBe("Indomie Chicken is already in this list. Count it in one row.");
  });

  it("offers only the similar name, never a new product, for goods damaged, found or moved", async () => {
    const checked = await post("stock-change", owner.token, {
      rows: [
        { product: "Semovita-10kg", change: "remove", reason: "damaged", quantity: "1", unit: "", note: "Bag torn" },
        { product: "Coca-Cola 50cl", change: "add", reason: "found", quantity: "1", unit: "", note: "Behind the fridge" },
      ],
      newItems: [{ name: "Coca-Cola 50cl", as: "product" }],
    });
    expect(checked.body.data.canAddItems).toBe(false);
    expect(checked.body.data.results[0].status).toBe("create");
    expect(checked.body.data.results[1].errors[0].message).toBe('"Coca-Cola 50cl" is not in your products. Fix the name to match one.');
    expect(checked.body.data.newItems.map((item: { as: string }) => item.as)).toEqual(["similar", "fix"]);
  });
});
