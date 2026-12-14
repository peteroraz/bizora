import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, expectBalancedBooks, password, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

/** ADR-092: orders from a storefront, saved with a number before WhatsApp, then made into sales. */
describe("online orders", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let chosen = "";
  let cashier = "";
  let riceId = "";
  const url = "/api/v1/public/storefronts/mama-chi/orders";
  const order = (extra: Record<string, unknown> = {}) => ({ name: "Emeka Obi", phone: "0803 555 0101", lines: [{ item: "rice-50kg", quantity: 2 }], consent: true, openedMs: 9000, ...extra });
  const orders = async (token: string, status = "open") => (await request(h.http).get(`/api/v1/online-orders?status=${status}`).set(auth(token)).expect(200)).body.data;
  const sell = (token: string, extra: Record<string, unknown> = {}) =>
    request(h.http)
      .post("/api/v1/sales")
      .set(auth(token))
      .send({ lines: [{ productId: riceId, quantity: "2", unit: "bag" }], payments: [{ method: "cash", amountMinor: "15000000" }], ...extra })
      .expect(201);

  beforeAll(async () => {
    h = await boot(testEnv({ EMAIL_PROVIDER: "console" }));
    owner = await shop(h.http, "owner@orders.test", "Mama Chi Provisions");
    other = await shop(h.http, "other@orders.test", "Quiet Provisions");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "mama-chi" }).expect(200);
    riceId = await product(h.http, owner.token, "Rice 50kg", "7500000", "40", "bag");
    const beans = await product(h.http, owner.token, "Beans 25kg", "4000000", "20", "bag");
    for (const productId of [riceId, beans]) await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId }).expect(201);
    cashier = await staff(h.http, owner, "cashier@orders.test", "CASHIER");
    const invited = await request(h.http)
      .post("/api/v1/invitations")
      .set(auth(owner.token))
      .send({ email: "sales@orders.test", role: "SALES", businessId: owner.businessId, branchId: owner.branchId, receivesEnquiries: true })
      .expect(201);
    await request(h.http).post("/api/v1/invitations/accept").send({ token: invited.body.data.invitation.token, displayName: "Sales Sade", password }).expect(201);
    chosen = (await request(h.http).post("/api/v1/auth/login").send({ email: "sales@orders.test", password }).expect(201)).body.data.accessToken;
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  it("takes no orders while the storefront is offline", async () => {
    await request(h.http).post(url).send(order()).expect(404);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
  });

  it("needs a name, a phone, agreement to be contacted and something on the list", async () => {
    expect(JSON.stringify((await request(h.http).post(url).send(order({ name: "" })).expect(400)).body)).toContain("Enter your name.");
    await request(h.http).post(url).send(order({ consent: false })).expect(400);
    expect((await request(h.http).post(url).send(order({ phone: "12345" })).expect(400)).body.error.message).toContain("Check your phone number");
    await request(h.http).post(url).send(order({ lines: [] })).expect(400);
    expect((await request(h.http).post(url).send(order({ lines: [{ item: "not-on-the-page", quantity: 1 }] })).expect(400)).body.error.message).toContain("no longer on this page");
  });

  it("saves the order with a number, priced from the storefront, and tells the right people", async () => {
    const sent = await request(h.http)
      .post(url)
      .send(order({ via: "whatsapp", lines: [{ item: "rice-50kg", quantity: 2 }, { item: "beans-25kg", quantity: 1 }, { item: "rice-50kg", quantity: 1 }, { item: "gone", quantity: 4 }], priceMinor: "1" }))
      .expect(201);
    expect(sent.body.data).toEqual({ sent: true, code: "W-1001" });
    const listed = await orders(owner.token);
    expect(listed.openCount).toBe(1);
    expect(listed.items[0]).toMatchObject({
      code: "W-1001",
      name: "Emeka Obi",
      phoneE164: "+2348035550101",
      totalMinor: "26500000",
      currency: "NGN",
      via: "whatsapp",
      status: "open",
      old: false,
      saleId: null,
      lines: [
        { name: "Rice 50kg", unit: "bag", quantity: 3, priceMinor: "7500000", productId: riceId },
        { name: "Beans 25kg", unit: "bag", quantity: 1, priceMinor: "4000000" },
      ],
    });
    const alerts = async (token: string) => ((await request(h.http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as { kind: string }[]).filter((item) => item.kind === "online.order").length;
    expect(await alerts(owner.token)).toBe(1);
    expect(await alerts(chosen)).toBe(1);
    expect(await alerts(cashier)).toBe(0);
    const next = await request(h.http).post(url).send(order({ name: "Bola Ade", phone: "08035550202" })).expect(201);
    expect(next.body.data.code).toBe("W-1002");
  });

  it("keeps nothing a robot sends, and limits orders per phone a day", async () => {
    expect((await request(h.http).post(url).send(order({ website: "spam" })).expect(201)).body.data).toEqual({ sent: true, code: null });
    expect((await request(h.http).post(url).send(order({ openedMs: 500 })).expect(201)).body.data.code).toBeNull();
    for (let index = 0; index < 3; index += 1) await request(h.http).post(url).send(order({ phone: "08035550303" })).expect(201);
    for (let index = 0; index < 2; index += 1) await request(h.http).post(url).send(order({ phone: "08035550303" })).expect(201);
    const sixth = await request(h.http).post(url).send(order({ phone: "08035550303" })).expect(429);
    expect(sixth.body.error.message).toContain("Send this one on WhatsApp without saving it");
  });

  it("shows orders only to the owner, managers and the people chosen", async () => {
    await request(h.http).get("/api/v1/online-orders").set(auth(cashier)).expect(403);
    expect((await orders(chosen)).items.length).toBeGreaterThan(0);
    expect((await orders(other.token)).items).toEqual([]);
  });

  it("marks the order sold by the sale made from it, counts it as Bukzora Online, and opens it again if the sale is cancelled", async () => {
    const first = (await orders(owner.token)).items.find((item: { code: string }) => item.code === "W-1001");
    const sale = await sell(chosen, { onlineOrderId: first.id, note: "Bukzora Online order W-1001" });
    const sold = (await orders(owner.token, "sold")).items.find((item: { code: string }) => item.code === "W-1001");
    expect(sold).toMatchObject({ status: "sold", saleId: sale.body.data.sale.id, saleNumber: "R-000001", handledByName: "Sales Sade" });

    // A second sale from the same order (two staff at once, or an offline sale arriving late) is kept.
    const again = await sell(owner.token, { onlineOrderId: first.id });
    const report = (await request(h.http).get("/api/v1/sales/report?period=month").set(auth(owner.token)).expect(200)).body.data;
    expect(report.online).toEqual({ count: 2, totalMinor: "30000000" });
    expect((await orders(owner.token, "sold")).items.find((item: { code: string }) => item.code === "W-1001").saleId).toBe(sale.body.data.sale.id);

    // Closing a sold order is refused; cancelling its sale gives it back.
    await request(h.http).patch(`/api/v1/online-orders/${first.id}`).set(auth(owner.token)).send({ status: "closed" }).expect(409);
    await request(h.http).post(`/api/v1/sales/${sale.body.data.sale.id}/void`).set(auth(owner.token)).send({ reason: "Customer changed their mind" }).expect(200);
    expect((await orders(owner.token)).items.find((item: { code: string }) => item.code === "W-1001")).toMatchObject({ status: "open", saleId: null });
    expect(again.body.data.sale.id).toBeTruthy();
    await expectBalancedBooks(h.client, owner.tenantId);
  });

  it("closes an order no sale will come from, and opens it again", async () => {
    const second = (await orders(owner.token)).items.find((item: { code: string }) => item.code === "W-1002");
    const closed = await request(h.http).patch(`/api/v1/online-orders/${second.id}`).set(auth(chosen)).send({ status: "closed" }).expect(200);
    expect(closed.body.data.order).toMatchObject({ status: "closed" });
    expect((await orders(owner.token, "closed")).items.map((item: { code: string }) => item.code)).toEqual(["W-1002"]);
    await request(h.http).patch(`/api/v1/online-orders/${second.id}`).set(auth(owner.token)).send({ status: "open" }).expect(200);
  });

  it("does not link a sale to another business's order", async () => {
    const first = (await orders(owner.token)).items.find((item: { code: string }) => item.code === "W-1001");
    const outside = await product(h.http, other.token, "Garri 10kg", "1200000", "10", "bag");
    const sale = await request(h.http)
      .post("/api/v1/sales")
      .set(auth(other.token))
      .send({ lines: [{ productId: outside, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "1200000" }], onlineOrderId: first.id })
      .expect(201);
    const linked = await h.client.query<{ online_order_id: string | null }>("SELECT online_order_id FROM sales WHERE id = $1", [sale.body.data.sale.id]);
    expect(linked.rows[0]?.online_order_id).toBeNull();
    expect((await orders(owner.token)).items.find((item: { code: string }) => item.code === "W-1001").status).toBe("open");
  });
});
