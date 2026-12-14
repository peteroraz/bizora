import { readFileSync } from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, boot, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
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
const addPhoto = async (http: Harness["http"], token: string, productId: string) =>
  ((await request(http).post(`/api/v1/products/${productId}/photos`).set(auth(token)).send({ contentType: "image/png", dataBase64: png(400, 400) }).expect(201)).body.data.items as { id: string }[])[0]!.id;
/** Fields a storefront item may carry (ADR-078). Anything else is a leak. */
const ITEM_FIELDS = ["availability", "category", "description", "featured", "isNew", "kind", "name", "photos", "priceMinor", "priceMode", "promo", "promoEnds", "slug", "unit"];

describe("ADR-078: Bukzora Online storefront", () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  let boss = "";
  let riceId = "";
  let beansId = "";
  let ricePhoto = "";
  let beansPhoto = "";
  let riceListing = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });

  beforeAll(async () => {
    google = await fakeGoogle();
    h = await boot(
      testEnv({
        EMAIL_PROVIDER: "console",
        GOOGLE_OAUTH_CLIENT_ID: "google-test-client",
        GOOGLE_OAUTH_CLIENT_SECRET: "google-test-secret",
        GOOGLE_OAUTH_ISSUER: google.issuer,
        ADMIN_WEB_ORIGIN: ADMIN,
        ADMIN_BOOTSTRAP_EMAILS: "boss@bizora.test",
      }),
    );
    owner = await shop(h.http, "owner@online.test", "Mama Ada Stores");
    other = await shop(h.http, "other@online.test", "Quiet Provisions");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "mama-ada" }).expect(200);
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(other.token)).send({ handle: "quiet-provisions" }).expect(200);
    riceId = await product(h.http, owner.token, "Rice 50kg", "7500000", "10");
    beansId = await product(h.http, owner.token, "Beans 25kg", "4000000", "10");
    ricePhoto = await addPhoto(h.http, owner.token, riceId);
    beansPhoto = await addPhoto(h.http, owner.token, beansId);
    cashier = await staff(h.http, owner, "cashier@online.test", "CASHIER");
    boss = await google.signIn(h.http, "boss@bizora.test", "g-boss");
  }, 90_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  it("is for people with online.manage only", async () => {
    await request(h.http).get("/api/v1/online").set(auth(cashier)).expect(403);
    await request(h.http).post("/api/v1/online/listings").set(auth(cashier)).send({ productId: riceId }).expect(403);
    const overview = await request(h.http).get("/api/v1/online").set(auth(owner.token)).expect(200);
    expect(overview.body.data.online).toMatchObject({ handle: "mama-ada", live: false, listings: [], settings: { published: false, showOnGoogle: false } });
  });

  it("is in the side menu of new businesses, and the migration adds it to existing ones", async () => {
    const menu = async () => (await request(h.http).get("/api/v1/businesses").set(auth(owner.token)).expect(200)).body.data.items[0].visibleModules as string[];
    expect(await menu()).toContain("online");
    // A business set up before Bukzora Online had no such menu item.
    await h.client.query("UPDATE businesses SET visible_modules = array_remove(visible_modules, 'online') WHERE id = $1", [owner.businessId]);
    expect(await menu()).not.toContain("online");
    await h.client.exec(readFileSync(new URL("../drizzle/0058_online_menu.sql", import.meta.url), "utf8"));
    expect(await menu()).toContain("online");
    // Owners can still hide it in Settings › Setup.
    const hidden = (await menu()).filter((item) => item !== "online");
    await request(h.http).patch(`/api/v1/businesses/${owner.businessId}`).set(auth(owner.token)).send({ visibleModules: hidden }).expect(200);
    expect(await menu()).not.toContain("online");
    await request(h.http).patch(`/api/v1/businesses/${owner.businessId}`).set(auth(owner.token)).send({ visibleModules: [...hidden, "online"] }).expect(200);
    expect(await menu()).toContain("online");
  });

  it("will not go online with nothing on it", async () => {
    const refused = await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(400);
    expect(refused.body.error.code).toBe("NOTHING_LISTED");
    await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(404);
  });

  it("lists products with a slug, a price and stock in words, and refuses another business's product", async () => {
    const added = await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: riceId, description: "Long grain, no stones", featured: true }).expect(201);
    riceListing = added.body.data.listing.id;
    expect(added.body.data.listing.slug).toBe("rice-50kg");
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: riceId }).expect(409);
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: beansId, priceMode: "hidden" }).expect(201);
    const theirs = await product(h.http, other.token, "Quiet sugar", "100000");
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: theirs }).expect(404);
    const candidates = await request(h.http).get("/api/v1/online/candidates?q=").set(auth(owner.token)).expect(200);
    expect(candidates.body.data.candidates.map((item: { name: string }) => item.name)).not.toContain("Rice 50kg");
    expect(JSON.stringify(candidates.body)).not.toContain("Quiet sugar");
  });

  it("shows the storefront once published, with only the allowed fields", async () => {
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true, headline: "Fresh food stuff, fair prices", hoursText: "Mon–Sat 8am–7pm" }).expect(200);
    const page = await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200);
    const storefront = page.body.data.storefront;
    expect(storefront).toMatchObject({ handle: "mama-ada", name: "Mama Ada Stores", headline: "Fresh food stuff, fair prices", currency: "NGN", showOnGoogle: false });
    expect(storefront.items).toHaveLength(2);
    const [rice, beans] = storefront.items;
    expect(rice).toMatchObject({ slug: "rice-50kg", priceMinor: "7500000", priceMode: "price", availability: "in_stock", featured: true, unit: "bag", description: "Long grain, no stones" });
    expect(rice.photos).toEqual([{ id: ricePhoto, v: expect.stringMatching(/^[0-9a-f]{12}$/) }]);
    expect(beans).toMatchObject({ priceMinor: null, priceMode: "hidden" });
    for (const item of storefront.items) expect(Object.keys(item).sort()).toEqual(ITEM_FIELDS);
    // No cost, stock count, supplier or internal id reaches the public.
    const text = JSON.stringify(page.body);
    for (const word of ["cost", "Cost", "quantity", "supplier", riceId, owner.tenantId, owner.businessId]) expect(text).not.toContain(word);
    const one = await request(h.http).get("/api/v1/public/storefronts/mama-ada/items/rice-50kg").expect(200);
    expect(one.body.data.item.name).toBe("Rice 50kg");
    await request(h.http).get("/api/v1/public/storefronts/mama-ada/items/nothing-here").expect(404);
    // Another business's storefront is not there just because it has a link name.
    await request(h.http).get("/api/v1/public/storefronts/quiet-provisions").expect(404);
  });

  it("says Low when stock runs down, never the number", async () => {
    await request(h.http)
      .post("/api/v1/sales")
      .set(auth(owner.token))
      .send({ lines: [{ productId: riceId, quantity: "8", unit: "bag" }], payments: [{ method: "cash", amountMinor: "60000000" }] })
      .expect(201);
    const page = await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200);
    expect(page.body.data.storefront.items[0].availability).toBe("low");
    await request(h.http).patch(`/api/v1/online/listings/${riceListing}`).set(auth(owner.token)).send({ availabilityMode: "contact", priceMode: "request" }).expect(200);
    const after = await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200);
    expect(after.body.data.storefront.items[0]).toMatchObject({ availability: "contact", priceMode: "request", priceMinor: null });
  });

  it("serves photos of listed products only", async () => {
    const photo = await request(h.http).get(`/api/v1/public/storefronts/mama-ada/photos/${ricePhoto}`).expect(200);
    expect(photo.headers["content-type"]).toMatch(/^image\//);
    // Kept only briefly, so a photo stops showing soon after a takedown or removal.
    expect(photo.headers["cache-control"]).toBe("public, max-age=600");
    // Not listed any more: its photo goes too.
    const beansListing = (await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online.listings.find((item: { productId: string }) => item.productId === beansId).id;
    await request(h.http).delete(`/api/v1/online/listings/${beansListing}`).set(auth(owner.token)).expect(200);
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/photos/${beansPhoto}`).expect(404);
    // A photo through another storefront's link is not found.
    await request(h.http).get(`/api/v1/public/storefronts/quiet-provisions/photos/${ricePhoto}`).expect(404);
    await request(h.http).get("/api/v1/public/storefronts/mama-ada/photos/not-an-id").expect(404);
  });

  it("is on Google only when the owner says so", async () => {
    let map = await request(h.http).get("/api/v1/public/storefronts/_sitemap").expect(200);
    expect(map.body.data.storefronts).toEqual([]);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ showOnGoogle: true }).expect(200);
    map = await request(h.http).get("/api/v1/public/storefronts/_sitemap").expect(200);
    expect(map.body.data.storefronts).toEqual([{ handle: "mama-ada", updatedAt: expect.any(String), items: [{ slug: "rice-50kg", updatedAt: expect.any(String) }] }]);
    expect((await request(h.http).get("/api/v1/public/storefronts/mama-ada")).body.data.storefront.showOnGoogle).toBe(true);
  });

  it("drops a product no longer sold from the page, its photo and the sitemap", async () => {
    const yam = await product(h.http, owner.token, "Yam tuber", "350000", "40");
    const yamPhoto = await addPhoto(h.http, owner.token, yam);
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: yam }).expect(201);
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/photos/${yamPhoto}`).expect(200);
    let map = (await request(h.http).get("/api/v1/public/storefronts/_sitemap")).body.data.storefronts[0];
    expect(map.items.map((item: { slug: string }) => item.slug)).toContain("yam-tuber");

    await request(h.http).post(`/api/v1/products/${yam}/archive`).set(auth(owner.token)).send({ reason: "Stopped selling yam" }).expect(200);
    const page = (await request(h.http).get("/api/v1/public/storefronts/mama-ada")).body.data.storefront;
    expect(page.items.map((item: { slug: string }) => item.slug)).not.toContain("yam-tuber");
    await request(h.http).get("/api/v1/public/storefronts/mama-ada/items/yam-tuber").expect(404);
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/photos/${yamPhoto}`).expect(404);
    map = (await request(h.http).get("/api/v1/public/storefronts/_sitemap")).body.data.storefronts[0];
    expect(map.items).toEqual([{ slug: "rice-50kg", updatedAt: expect.any(String) }]);
    // The owner still sees it, marked, to remove or bring back.
    const listed = (await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online.listings;
    expect(listed.find((item: { slug: string }) => item.slug === "yam-tuber")).toMatchObject({ archived: true, warnings: expect.arrayContaining(["archived"]) });
  });

  it("lets only one business of a company be online", async () => {
    const second = await h.client.query<{ id: string }>(
      `INSERT INTO businesses SELECT (jsonb_populate_record(NULL::businesses, to_jsonb(b) || jsonb_build_object('id', gen_random_uuid(), 'name', 'Mama Ada Two'))).* FROM businesses b WHERE b.id = $1 RETURNING id`,
      [owner.businessId],
    );
    await h.client.query("UPDATE online_settings SET published = false WHERE tenant_id = $1", [owner.tenantId]);
    await h.client.query("INSERT INTO online_settings (tenant_id, business_id, published) VALUES ($1, $2, true)", [owner.tenantId, second.rows[0]!.id]);
    const refused = await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(409);
    expect(refused.body.error.code).toBe("OTHER_BUSINESS_ONLINE");
    expect((await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online.otherBusinessOnline).toBe(true);
    await h.client.query("DELETE FROM online_settings WHERE business_id = $1", [second.rows[0]!.id]);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
  });

  it("hides the storefront while the business is suspended", async () => {
    await h.client.query("UPDATE organizations SET bizora_hold = 'suspended', hold_reason_code = 'terms', hold_since = now() WHERE id = $1", [owner.tenantId]);
    await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(404);
    await request(h.http).get(`/api/v1/public/storefronts/mama-ada/photos/${ricePhoto}`).expect(404);
    expect((await request(h.http).get("/api/v1/public/storefronts/_sitemap")).body.data.storefronts).toEqual([]);
    await h.client.query("UPDATE organizations SET bizora_hold = 'none', hold_reason_code = NULL, hold_since = NULL WHERE id = $1", [owner.tenantId]);
    await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200);
  });

  it("lets Bukzora support take it down with a reason, tells the owner, and the owner cannot put it back", async () => {
    const url = `/api/admin/v1/businesses/${owner.tenantId}/storefront`;
    await request(h.http).post(`${url}/take-down`).set(as(boss)).send({ reason: "x" }).expect(400);
    const done = await request(h.http).post(`${url}/take-down`).set(as(boss)).send({ reason: "Fake designer bags reported" }).expect(200);
    expect(done.body.data.storefront).toMatchObject({ handle: "mama-ada", published: true, takenDown: { reason: "Fake designer bags reported" } });
    await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(404);
    const notes = await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    expect(notes.body.data.items.map((item: { kind: string }) => item.kind)).toContain("online.taken_down");
    const overview = (await request(h.http).get("/api/v1/online").set(auth(owner.token))).body.data.online;
    expect(overview).toMatchObject({ live: false, settings: { takenDown: { reason: "Fake designer bags reported" } } });
    // Off and on again does not undo it.
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: false }).expect(200);
    const again = await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(403);
    expect(again.body.error.code).toBe("TAKEN_DOWN");
    // The shop keeps selling.
    await request(h.http)
      .post("/api/v1/sales")
      .set(auth(owner.token))
      .send({ lines: [{ productId: riceId, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "7500000" }] })
      .expect(201);
    await request(h.http).post(`${url}/restore`).set(as(boss)).send({ reason: "Owner removed the bags" }).expect(200);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    await request(h.http).get("/api/v1/public/storefronts/mama-ada").expect(200);
    const staffLog = await h.client.query<{ action: string }>("SELECT action FROM admin_audit WHERE tenant_id = $1 ORDER BY created_at", [owner.tenantId]);
    expect(staffLog.rows.map((row) => row.action)).toEqual(["online.taken_down", "online.restored"]);
  });

  it("records every change in the business's activity log", async () => {
    const log = await h.client.query<{ action: string }>("SELECT action FROM audit_events WHERE tenant_id = $1 AND action LIKE 'online.%' ORDER BY created_at", [owner.tenantId]);
    const actions = log.rows.map((row) => row.action);
    for (const action of ["online.listed", "online.published", "online.settings_changed", "online.listing_changed", "online.unlisted", "online.unpublished", "online.taken_down", "online.restored"]) expect(actions).toContain(action);
  });
});
