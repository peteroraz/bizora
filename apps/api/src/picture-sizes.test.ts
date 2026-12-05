import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, product, shop, type Harness, type Shop } from "./test-support.js";

/** A picture header of the given size, padded to about `bytes` long, as a phone photo shrunk by the app would be. */
function picture(width: number, height: number, bytes: number) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.alloc(Math.max(0, bytes - header.length), 7)]).toString("base64");
}

/** ADR-091: every picture route takes a photo the app has shrunk (up to 600 KB) and answers in plain words above it. */
describe("picture sizes on every upload", () => {
  let harness: Harness;
  let owner: Shop;
  let productId = "";

  beforeAll(async () => {
    harness = await boot();
    owner = await shop(harness.http, "owner@pictures.test", "Mama Chi Provisions");
    productId = await product(harness.http, owner.token, "Rice 50kg", "7800000", "10", "bag");
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  const shrunk = { contentType: "image/png", dataBase64: picture(1280, 960, 580 * 1024) };

  it("takes a shrunk photo for a product, the online welcome page and a support report", async () => {
    await request(harness.http).post(`/api/v1/products/${productId}/photos`).set(auth(owner.token)).send(shrunk).expect(201);
    await request(harness.http).post("/api/v1/online/home-photos").set(auth(owner.token)).send(shrunk).expect(201);
    await request(harness.http).post("/api/v1/support/reports").set(auth(owner.token)).send({ kind: "problem", message: "The receipt did not print.", screenshot: shrunk }).expect(201);
  });

  it("says in plain words when a picture is over the limit, rather than failing the request", async () => {
    const big = { contentType: "image/png", dataBase64: picture(1280, 960, 700 * 1024) };
    const photo = await request(harness.http).post("/api/v1/online/home-photos").set(auth(owner.token)).send(big).expect(400);
    expect(JSON.stringify(photo.body.error)).toContain("too large");
    const report = await request(harness.http).post("/api/v1/support/reports").set(auth(owner.token)).send({ kind: "problem", message: "The receipt did not print.", screenshot: big }).expect(400);
    expect(JSON.stringify(report.body.error)).toContain("too large");
  });
});
