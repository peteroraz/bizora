import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

/** A PNG header is all the photo checks read (as in sprint7g.test.ts). */
function png(width: number, height: number) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(`pixels ${width}x${height} ${Math.random()}`)]).toString("base64");
}

describe("ADR-079: Bukzora Online welcome page, prices switch and Add all", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  const names = ["Rice 50kg", "Rice 25kg", "Beans 25kg", "Garri 10kg", "Palm oil 25L"];

  beforeAll(async () => {
    h = await boot(testEnv({ EMAIL_PROVIDER: "console" }));
    owner = await shop(h.http, "owner@welcome.test", "Mama Ada Stores");
    other = await shop(h.http, "other@welcome.test", "Quiet Provisions");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "mama-ada" }).expect(200);
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(other.token)).send({ handle: "quiet-provisions" }).expect(200);
    for (const name of names) await product(h.http, owner.token, name, "100000");
    await request(h.http).post("/api/v1/products").set(auth(owner.token)).send({ name: "Delivery in Lagos", baseUnit: "trip", priceMinor: "300000", itemType: "service" }).expect(201);
    await product(h.http, other.token, "Quiet sugar", "100000");
    cashier = await staff(h.http, owner, "cashier@welcome.test", "CASHIER");
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  it("adds every item the search finds, of the chosen kind, with free slugs, in one go", async () => {
    await request(h.http).post("/api/v1/online/listings/add-all").set(auth(cashier)).send({}).expect(403);
    const found = await request(h.http).get("/api/v1/online/candidates?q=rice&kind=product").set(auth(owner.token)).expect(200);
    expect(found.body.data.total).toBe(2);
    expect(found.body.data.candidates.map((item: { name: string }) => item.name)).toEqual(["Rice 25kg", "Rice 50kg"]);

    const rice = await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({ q: "rice", kind: "product" }).expect(200);
    expect(rice.body.data.added).toBe(2);
    // Services only: the delivery, not the goods.
    const services = await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({ kind: "service" }).expect(200);
    expect(services.body.data.added).toBe(1);
    // Everything else; nothing twice, and never another business's items.
    const rest = await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({}).expect(200);
    expect(rest.body.data.added).toBe(3);
    const again = await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({}).expect(200);
    expect(again.body.data.added).toBe(0);
    const listings = (await request(h.http).get("/api/v1/online").set(auth(owner.token)).expect(200)).body.data.online.listings as { name: string; slug: string; priceMode: string; availabilityMode: string; kind: string }[];
    expect(listings.map((item) => item.name).sort()).toEqual([...names, "Delivery in Lagos"].sort());
    expect(new Set(listings.map((item) => item.slug)).size).toBe(listings.length);
    expect(listings.find((item) => item.name === "Rice 50kg")).toMatchObject({ slug: "rice-50kg", priceMode: "price", availabilityMode: "stock" });
    expect(listings.find((item) => item.name === "Delivery in Lagos")).toMatchObject({ kind: "service", availabilityMode: "contact" });
    const log = await h.client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = 'online.listed_many' ORDER BY created_at", [owner.tenantId]);
    expect(log.rows.map((row) => (JSON.parse(row.metadata_json) as { count: number }).count)).toEqual([2, 1, 3]);
  });

  it("shows every item as Ask for price when the owner turns prices off", async () => {
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    let items = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront.items as { name: string; priceMinor: string | null; priceMode: string }[];
    expect(items.find((item) => item.name === "Rice 50kg")).toMatchObject({ priceMinor: "100000", priceMode: "price" });

    const saved = await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ showPrices: false }).expect(200);
    expect(saved.body.data.settings.showPrices).toBe(false);
    items = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront.items;
    for (const item of items) expect(item).toMatchObject({ priceMinor: null, priceMode: "request" });
    const one = await request(h.http).get("/api/v1/public/storefronts/mama-ada/items/rice-50kg").expect(200);
    expect(one.body.data.item).toMatchObject({ priceMinor: null, priceMode: "request" });
    // An item hidden on its own stays without a price line.
    const garri = ((await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online.listings as { id: string; name: string }[]).find((item) => item.name === "Garri 10kg")!;
    await request(h.http).patch(`/api/v1/online/listings/${garri.id}`).set(auth(owner.token)).send({ priceMode: "hidden" }).expect(200);
    items = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront.items;
    expect(items.find((item) => item.name === "Garri 10kg")).toMatchObject({ priceMinor: null, priceMode: "hidden" });

    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ showPrices: true }).expect(200);
    items = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront.items;
    expect(items.find((item) => item.name === "Rice 50kg")).toMatchObject({ priceMinor: "100000", priceMode: "price" });
  });

  it("says when a promotion ends, in the business's own day", async () => {
    const storefront = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront as { today: string };
    expect(storefront.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const rice = ((await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online.listings as { id: string; name: string }[]).find((item) => item.name === "Rice 50kg")!;
    await request(h.http).patch(`/api/v1/online/listings/${rice.id}`).set(auth(owner.token)).send({ promoText: "10% off", promoTo: storefront.today }).expect(200);
    const items = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront.items as { name: string; promo: string | null; promoEnds: string | null }[];
    expect(items.find((item) => item.name === "Rice 50kg")).toMatchObject({ promo: "10% off", promoEnds: storefront.today });
    expect(items.find((item) => item.name === "Beans 25kg")).toMatchObject({ promo: null, promoEnds: null });
  });

  it("keeps up to 6 welcome photos in the owner's order, served only while the storefront is live", async () => {
    const upload = (token: string, size = 800) => request(h.http).post("/api/v1/online/home-photos").set(auth(token)).send({ contentType: "image/png", dataBase64: png(size, size) });
    await upload(cashier).expect(403);
    const small = await upload(owner.token, 200).expect(400);
    expect(small.body.error.message).toContain("too small");
    let photos: { id: string; v: string }[] = [];
    for (let n = 0; n < 6; n += 1) photos = (await upload(owner.token).expect(201)).body.data.items;
    expect(photos).toHaveLength(6);
    const seventh = await upload(owner.token).expect(409);
    expect(seventh.body.error.code).toBe("TOO_MANY_PHOTOS");

    const storefront = (await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200)).body.data.storefront;
    expect(storefront.homePhotos).toEqual(photos);
    const last = photos[5]!;
    const first = await request(h.http).post(`/api/v1/online/home-photos/${last.id}/first`).set(auth(owner.token)).expect(200);
    expect(first.body.data.items[0].id).toBe(last.id);
    const removed = await request(h.http).delete(`/api/v1/online/home-photos/${photos[0]!.id}`).set(auth(owner.token)).expect(200);
    expect(removed.body.data.items.map((photo: { id: string }) => photo.id)).toEqual([last.id, ...photos.slice(1, 5).map((photo) => photo.id)]);

    const served = await request(h.http).get(`/api/v1/public/storefronts/mama-ada/home-photos/${last.id}`).expect(200);
    expect(served.headers["content-type"]).toMatch(/^image\/png/);
    expect(served.headers["cache-control"]).toBe("public, max-age=600");
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/home-photos/${photos[0]!.id}`).expect(404);
    // Not through another storefront's link, and not from another business's owner screen.
    await request(h.http).get(`/api/v1/public/storefronts/quiet-provisions/home-photos/${last.id}`).expect(404);
    await request(h.http).get(`/api/v1/online/home-photos/${last.id}`).set(auth(other.token)).expect(404);
    await request(h.http).delete(`/api/v1/online/home-photos/${last.id}`).set(auth(other.token)).expect(404);
    // The owner sees their own, online or not.
    await request(h.http).get(`/api/v1/online/home-photos/${last.id}`).set(auth(owner.token)).expect(200);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: false }).expect(200);
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/home-photos/${last.id}`).expect(404);
    await request(h.http).get(`/api/v1/online/home-photos/${last.id}`).set(auth(owner.token)).expect(200);

    const log = await h.client.query<{ action: string }>("SELECT action FROM audit_events WHERE tenant_id = $1 AND action LIKE 'online.home_photo%'", [owner.tenantId]);
    expect(log.rows.map((row) => row.action).sort()).toEqual([...Array(6).fill("online.home_photo_added"), "online.home_photo_first", "online.home_photo_removed"].sort());
  });
});
