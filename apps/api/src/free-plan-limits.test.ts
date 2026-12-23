import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, boot, product, shop, testEnv, type Harness, type Shop } from "./test-support.js";

/** A PNG header is all the photo checks read (as in online-welcome.test.ts). */
function png(width: number, height: number) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(`pixels ${width}x${height} ${Math.random()}`)]).toString("base64");
}

type Listing = { id: string; name: string; slug: string; archived: boolean; hiddenByPlan: boolean };

describe("ADR-103: what the Free plan shows (2 photos a product, 2 welcome photos, 5 items online)", () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let boss = "";
  let owner: Shop;
  let paid: Shop;
  const ids: Record<string, string> = {};
  const names = ["Ankara 6 yards", "Beads set", "Cotton lace", "Damask roll", "Embroidered voile", "French lace", "George wrapper"];
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });
  const addPhoto = (token: string, productId: string) => request(h.http).post(`/api/v1/products/${productId}/photos`).set(auth(token)).send({ contentType: "image/png", dataBase64: png(400, 400) });
  const addHomePhoto = (token: string) => request(h.http).post("/api/v1/online/home-photos").set(auth(token)).send({ contentType: "image/png", dataBase64: png(800, 800) });
  const overview = async (token: string) => (await request(h.http).get("/api/v1/online").set(auth(token)).expect(200)).body.data.online;
  const storefront = async (handle: string) => (await request(h.http).get(`/api/v1/public/storefronts/${handle}`).expect(200)).body.data.storefront;

  beforeAll(async () => {
    google = await fakeGoogle();
    h = await boot(
      testEnv({
        DEFAULT_PLAN_CODE: "free",
        EMAIL_PROVIDER: "console",
        GOOGLE_OAUTH_CLIENT_ID: "google-test-client",
        GOOGLE_OAUTH_CLIENT_SECRET: "google-test-secret",
        GOOGLE_OAUTH_ISSUER: google.issuer,
        ADMIN_WEB_ORIGIN: "http://admin.bizora.test",
        ADMIN_BOOTSTRAP_EMAILS: "boss@bizora.test",
      }),
    );
    owner = await shop(h.http, "owner@freeplan.test", "Kemi Fabrics");
    paid = await shop(h.http, "owner@paidplan.test", "Tola Fabrics");
    await h.client.query("UPDATE organization_plans SET plan_code = 'growth' WHERE tenant_id = $1", [paid.tenantId]);
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "kemi-fabrics" }).expect(200);
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(paid.token)).send({ handle: "tola-fabrics" }).expect(200);
    for (const name of names) ids[name] = await product(h.http, owner.token, name, "500000");
    ids.paid = await product(h.http, paid.token, "Silk scarf", "300000");
    boss = await google.signIn(h.http, "boss@bizora.test", "g-boss");
  }, 90_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  it("lets a Free product have 2 photos, says why the third is refused, and a paid plan have 5", async () => {
    const rice = ids["Ankara 6 yards"]!;
    await addPhoto(owner.token, rice).expect(201);
    const second = await addPhoto(owner.token, rice).expect(201);
    expect(second.body.data).toMatchObject({ max: 2, plan: "Free", capped: true });
    const third = await addPhoto(owner.token, rice).expect(402);
    expect(third.body.error).toMatchObject({ code: "PLAN_LIMIT", message: "Your Free plan allows 2 photos a product. Remove one, or upgrade to add up to 5." });

    for (let n = 0; n < 5; n += 1) await addPhoto(paid.token, ids.paid!).expect(201);
    const sixth = await addPhoto(paid.token, ids.paid!).expect(409);
    expect(sixth.body.error.code).toBe("TOO_MANY_PHOTOS");
    expect((await request(h.http).get(`/api/v1/products/${ids.paid}/photos`).set(auth(paid.token)).expect(200)).body.data).toMatchObject({ max: 5, capped: false });
  });

  it("lets the Free welcome page have 2 photos", async () => {
    await addHomePhoto(owner.token).expect(201);
    await addHomePhoto(owner.token).expect(201);
    const third = await addHomePhoto(owner.token).expect(402);
    expect(third.body.error.message).toBe("Your Free plan allows 2 welcome-page photos. Remove one, or upgrade to add up to 6.");
  });

  it("shows 5 items online at a time: one by one, then Add all adds only what fits", async () => {
    for (const name of names.slice(0, 3)) await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: ids[name] }).expect(201);
    const all = await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({}).expect(200);
    expect(all.body.data).toEqual({ added: 2, limitedTo: 5 });
    const full = await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: ids["George wrapper"] }).expect(402);
    expect(full.body.error).toMatchObject({ code: "PLAN_LIMIT", message: "Your Free plan shows 5 items online at a time. Remove one, or upgrade to show more." });
    await request(h.http).post("/api/v1/online/listings/add-all").set(auth(owner.token)).send({}).expect(402);
    const online = await overview(owner.token);
    expect(online.showLimits).toEqual({ plan: "Free", onlineItems: 5, homePhotos: 2, productPhotos: 2 });
    expect((online.listings as Listing[]).filter((item) => !item.archived)).toHaveLength(5);
  });

  it("keeps what was there before the limit, and shows only the first ones on the storefront", async () => {
    // As if listed before the plan had a limit: two more items and a third photo, straight into the database.
    const [{ next }] = (await h.client.query<{ next: number }>("SELECT coalesce(max(position) + 1, 0)::int AS next FROM online_listings WHERE tenant_id = $1", [owner.tenantId])).rows as [{ next: number }];
    for (const [index, name] of ["French lace", "George wrapper"].entries()) {
      await h.client.query(
        "INSERT INTO online_listings (id, tenant_id, business_id, product_id, slug, price_mode, availability_mode, position) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'price', 'stock', $5)",
        [owner.tenantId, owner.businessId, ids[name], name.toLowerCase().replace(/ /g, "-"), next + index],
      );
    }
    const ankara = ids["Ankara 6 yards"]!;
    await h.client.query(
      "INSERT INTO product_photos (id, tenant_id, business_id, product_id, position, content_type, data, byte_size, width, height, sha256) VALUES (gen_random_uuid(), $1, $2, $3, 2, 'image/png', '\\x00', 1, 400, 400, repeat('c', 64))",
      [owner.tenantId, owner.businessId, ankara],
    );
    const listings = (await overview(owner.token)).listings as Listing[];
    expect(listings.filter((item) => item.hiddenByPlan).map((item) => item.name)).toEqual(["French lace", "George wrapper"]);

    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
    const page = await storefront("kemi-fabrics");
    expect(page.items).toHaveLength(5);
    expect(page.items.map((item: { name: string }) => item.name)).not.toContain("French lace");
    expect(page.homePhotos).toHaveLength(2);
    const ankaraItem = page.items.find((item: { name: string }) => item.name === "Ankara 6 yards");
    expect(ankaraItem.photos).toHaveLength(2);
    // The third photo, and the hidden items' pages and orders, are not served.
    const third = (await h.client.query<{ id: string }>("SELECT id FROM product_photos WHERE product_id = $1 AND position = 2", [ankara])).rows[0]!.id;
    await request(h.http).get(`/api/v1/public/storefronts/kemi-fabrics/photos/${third}`).expect(404);
    await request(h.http).get(`/api/v1/public/storefronts/kemi-fabrics/photos/${ankaraItem.photos[0].id}`).expect(200);
    await request(h.http).get("/api/v1/public/storefronts/kemi-fabrics/items/french-lace").expect(404);
    const order = { name: "Emeka Obi", phone: "0803 555 0101", consent: true, openedMs: 9000 };
    await request(h.http).post("/api/v1/public/storefronts/kemi-fabrics/orders").send({ ...order, lines: [{ item: "french-lace", quantity: 1 }] }).expect(400);
    await request(h.http).post("/api/v1/public/storefronts/kemi-fabrics/orders").send({ ...order, lines: [{ item: page.items[0].slug, quantity: 1 }] }).expect(201);

    // Removing an item makes room: the next one in the owner's order shows.
    const beads = listings.find((item) => item.name === "Beads set")!;
    await request(h.http).delete(`/api/v1/online/listings/${beads.id}`).set(auth(owner.token)).expect(200);
    expect((await storefront("kemi-fabrics")).items.map((item: { name: string }) => item.name)).toContain("French lace");

    // On a paid plan everything shows again: nothing was deleted.
    await h.client.query("UPDATE organization_plans SET plan_code = 'growth' WHERE tenant_id = $1", [owner.tenantId]);
    const grown = await storefront("kemi-fabrics");
    expect(grown.items).toHaveLength(6);
    expect(grown.items.find((item: { name: string }) => item.name === "Ankara 6 yards").photos).toHaveLength(3);
    expect(((await overview(owner.token)).listings as Listing[]).some((item) => item.hiddenByPlan)).toBe(false);
    await h.client.query("UPDATE organization_plans SET plan_code = 'free' WHERE tenant_id = $1", [owner.tenantId]);
  });

  it("gives Free the profit and loss report only (ADR-100), as the stored Free plan says", async () => {
    await request(h.http).get("/api/v1/reports/profit-and-loss").set(auth(owner.token)).expect(200);
    const refused = await request(h.http).get("/api/v1/reports/balance-sheet").set(auth(owner.token)).expect(402);
    expect(refused.body.error.code).toBe("PLAN_FEATURE");
    await request(h.http).get("/api/v1/reports/balance-sheet").set(auth(paid.token)).expect(200);
  });

  it("keeps the limits when a plan is edited in the Admin portal, and changes them when asked", async () => {
    const base = { name: "Free", maxBranches: 2, maxStaff: 1, maxDevices: 1, aiMonthlyCredits: 200, features: { ai: true, online: true, whatsapp_automation: true }, reason: "Check the plan edit keeps limits" };
    await request(h.http).patch("/api/admin/v1/plans/free").set(as(boss)).send(base).expect(200);
    let plans = (await request(h.http).get("/api/admin/v1/plans").set(as(boss)).expect(200)).body.data.items as { code: string; limits: Record<string, unknown> }[];
    expect(plans.find((plan) => plan.code === "free")?.limits).toMatchObject({ productPhotos: 2, homePhotos: 2, onlineItems: 5 });
    await request(h.http).patch("/api/admin/v1/plans/free").set(as(boss)).send({ ...base, productPhotos: 3, onlineItems: null }).expect(200);
    plans = (await request(h.http).get("/api/admin/v1/plans").set(as(boss)).expect(200)).body.data.items;
    expect(plans.find((plan) => plan.code === "free")?.limits).toMatchObject({ productPhotos: 3, homePhotos: 2, onlineItems: null });
    await request(h.http).patch("/api/admin/v1/plans/free").set(as(boss)).send({ ...base, productPhotos: 9 }).expect(400);
    // The paid reports stay off for Free after an edit.
    await request(h.http).get("/api/v1/reports/balance-sheet").set(auth(owner.token)).expect(402);
  });
});
