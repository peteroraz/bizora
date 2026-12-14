import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, product, shop, testEnv, type Harness, type Shop } from "./test-support.js";

/** A PDF as bytes. Link targets are written plainly in the file, so they can be searched for. */
const pdf = (req: request.Test) =>
  req.buffer(true).parse((res, done) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => done(null, Buffer.concat(chunks)));
  });
const images = (body: Buffer) => (body.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length;

describe("ADR-081: receipts (and invoices, through the same branding) point to the storefront while it is online", () => {
  let h: Harness;
  let owner: Shop;
  let saleId = "";

  beforeAll(async () => {
    h = await boot(testEnv({ EMAIL_PROVIDER: "console" }));
    owner = await shop(h.http, "owner@qr.test", "Mama Ada Stores");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "mama-ada" }).expect(200);
    const rice = await product(h.http, owner.token, "Rice 50kg", "7500000");
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: rice }).expect(201);
    const sale = await request(h.http)
      .post("/api/v1/sales")
      .set(auth(owner.token))
      .send({ lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "7500000" }] })
      .expect(201);
    saleId = sale.body.data.sale.id;
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  const receipt = async () => Buffer.from((await pdf(request(h.http).get(`/api/v1/sales/${saleId}/documents/receipt`).set(auth(owner.token))).expect(200)).body as Buffer);

  it("has no storefront link while the storefront is offline", async () => {
    const body = await receipt();
    expect(body.toString("latin1")).not.toMatch(/\/URI \([^)]*\/mama-ada\)/);
    expect(images(body)).toBe(0);
  });

  it("carries the storefront's link and a QR code once it is online, and drops them when taken offline", async () => {
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    let body = await receipt();
    expect(body.toString("latin1")).toMatch(/\/URI \(https?:\/\/[^)]+\/mama-ada\)/);
    expect(images(body)).toBeGreaterThan(0);

    // Suspended by Bukzora: no link to a page customers cannot open.
    await h.client.query("UPDATE organizations SET bizora_hold = 'suspended', hold_reason_code = 'terms', hold_since = now() WHERE id = $1", [owner.tenantId]);
    body = await receipt();
    expect(body.toString("latin1")).not.toMatch(/\/URI \([^)]*\/mama-ada\)/);
    await h.client.query("UPDATE organizations SET bizora_hold = 'none', hold_reason_code = NULL, hold_since = NULL WHERE id = $1", [owner.tenantId]);

    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: false }).expect(200);
    body = await receipt();
    expect(body.toString("latin1")).not.toMatch(/\/URI \([^)]*\/mama-ada\)/);
    expect(images(body)).toBe(0);
  });
});
