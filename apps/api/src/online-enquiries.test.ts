import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

describe("ADR-080: enquiries from a storefront", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let manager = "";
  let chosen = "";
  let cashier = "";
  let admin = "";
  const url = "/api/v1/public/storefronts/mama-ada/enquiries";
  const form = (extra: Record<string, unknown> = {}) => ({ name: "Bola Ade", phone: "0803 555 0101", location: "Yaba", comment: "Do you deliver to Yaba?", consent: true, openedMs: 9000, ...extra });
  const inbox = async (token: string) => ((await request(h.http).get("/api/v1/notifications").set(auth(token)).expect(200)).body.data.items as { kind: string }[]).filter((item) => item.kind === "online.enquiry").length;

  beforeAll(async () => {
    h = await boot(testEnv({ EMAIL_PROVIDER: "console" }));
    owner = await shop(h.http, "owner@enquiry.test", "Mama Ada Stores");
    other = await shop(h.http, "other@enquiry.test", "Quiet Provisions");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "mama-ada" }).expect(200);
    const rice = await product(h.http, owner.token, "Rice 50kg", "7500000");
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: rice }).expect(201);
    manager = await staff(h.http, owner, "manager@enquiry.test", "MANAGER");
    cashier = await staff(h.http, owner, "cashier@enquiry.test", "CASHIER");
    admin = await staff(h.http, owner, "admin@enquiry.test", "ADMINISTRATOR");
    // Chosen to get enquiries when invited.
    const invited = await request(h.http)
      .post("/api/v1/invitations")
      .set(auth(owner.token))
      .send({ email: "sales@enquiry.test", role: "SALES", businessId: owner.businessId, branchId: owner.branchId, receivesEnquiries: true })
      .expect(201);
    await request(h.http).post("/api/v1/invitations/accept").send({ token: invited.body.data.invitation.token, displayName: "Sales Sade", password }).expect(201);
    chosen = (await request(h.http).post("/api/v1/auth/login").send({ email: "sales@enquiry.test", password }).expect(201)).body.data.accessToken;
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  it("takes no enquiries while the storefront is offline", async () => {
    await request(h.http).post(url).send(form()).expect(404);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
  });

  it("needs a name, a phone and agreement to be contacted; location and comment are optional", async () => {
    const noName = await request(h.http).post(url).send(form({ name: "" })).expect(400);
    expect(JSON.stringify(noName.body)).toContain("Enter your name.");
    await request(h.http).post(url).send(form({ consent: false })).expect(400);
    const badPhone = await request(h.http).post(url).send(form({ phone: "12345" })).expect(400);
    expect(badPhone.body.error.message).toContain("Check your phone number");
    await request(h.http).post(url).send({ name: "Tunde", phone: "08035550202", consent: true, openedMs: 9000 }).expect(201);
  });

  it("goes to the owner, managers and the people chosen, about the item asked about", async () => {
    await request(h.http).post(url).send(form({ item: "rice-50kg", via: "whatsapp" })).expect(201);
    expect(await inbox(owner.token)).toBe(2);
    expect(await inbox(manager)).toBe(2);
    expect(await inbox(chosen)).toBe(2);
    // Not chosen: neither a cashier nor, by default, an administrator.
    expect(await inbox(cashier)).toBe(0);
    expect(await inbox(admin)).toBe(0);

    const list = await request(h.http).get("/api/v1/enquiries").set(auth(manager)).expect(200);
    expect(list.body.data.newCount).toBe(2);
    expect(list.body.data.items[0]).toMatchObject({ name: "Bola Ade", phoneE164: "+2348035550101", location: "Yaba", comment: "Do you deliver to Yaba?", itemName: "Rice 50kg", status: "new", via: "whatsapp" });
    await request(h.http).get("/api/v1/enquiries").set(auth(chosen)).expect(200);
    await request(h.http).get("/api/v1/enquiries").set(auth(cashier)).expect(403);
    await request(h.http).get("/api/v1/enquiries").set(auth(admin)).expect(403);
    // Another business sees none of them.
    expect((await request(h.http).get("/api/v1/enquiries").set(auth(other.token)).expect(200)).body.data.items).toEqual([]);
  });

  it("takes numbers from any country", async () => {
    await request(h.http).post(url).send(form({ name: "Grace", phone: "+44 7400 123456" })).expect(201);
    const items = (await request(h.http).get("/api/v1/enquiries").set(auth(owner.token))).body.data.items as { name: string; phoneE164: string }[];
    expect(items.find((item) => item.name === "Grace")?.phoneE164).toBe("+447400123456");
  });

  it("keeps nothing from robots, and limits one phone to 3 a day", async () => {
    const before = (await request(h.http).get("/api/v1/enquiries?status=all").set(auth(owner.token))).body.data.items.length;
    await request(h.http).post(url).send(form({ website: "http://spam.example" })).expect(201);
    await request(h.http).post(url).send(form({ openedMs: 300 })).expect(201);
    expect((await request(h.http).get("/api/v1/enquiries?status=all").set(auth(owner.token))).body.data.items.length).toBe(before);

    // Bola already sent 1 today; two more are fine, then no more.
    await request(h.http).post(url).send(form({ comment: "Second" })).expect(201);
    await request(h.http).post(url).send(form({ comment: "Third" })).expect(201);
    const fourth = await request(h.http).post(url).send(form({ comment: "Fourth" })).expect(429);
    expect(fourth.body.error.message).toContain("message them on WhatsApp");
  });

  it("is marked handled by whoever replied, and can be linked to a customer of this business only", async () => {
    const [first] = (await request(h.http).get("/api/v1/enquiries").set(auth(owner.token))).body.data.items as { id: string }[];
    const handled = await request(h.http).patch(`/api/v1/enquiries/${first!.id}`).set(auth(chosen)).send({ status: "handled" }).expect(200);
    expect(handled.body.data.enquiry).toMatchObject({ status: "handled" });
    const listed = (await request(h.http).get("/api/v1/enquiries?status=handled").set(auth(owner.token))).body.data.items as { id: string; handledByName: string }[];
    expect(listed.find((item) => item.id === first!.id)?.handledByName).toBe("Sales Sade");
    await request(h.http).patch(`/api/v1/enquiries/${first!.id}`).set(auth(cashier)).send({ status: "new" }).expect(403);
    await request(h.http).patch(`/api/v1/enquiries/${first!.id}`).set(auth(other.token)).send({ status: "new" }).expect(404);

    const customer = (await request(h.http).post("/api/v1/customers").set(auth(owner.token)).send({ name: "Bola Ade", phone: "08035550101" }).expect(201)).body.data.customer.id;
    await request(h.http).patch(`/api/v1/enquiries/${first!.id}`).set(auth(owner.token)).send({ customerId: customer }).expect(200);
    const theirs = (await request(h.http).post("/api/v1/customers").set(auth(other.token)).send({ name: "Not yours", phone: "08035550303" }).expect(201)).body.data.customer.id;
    await request(h.http).patch(`/api/v1/enquiries/${first!.id}`).set(auth(owner.token)).send({ customerId: theirs }).expect(404);
  });

  it("lets the owner choose who else gets enquiries, without a new sign-in", async () => {
    const people = (await request(h.http).get("/api/v1/memberships").set(auth(owner.token)).expect(200)).body.data.items as { membershipId: string; email: string; receivesEnquiries: boolean }[];
    expect(people.find((person) => person.email === "sales@enquiry.test")?.receivesEnquiries).toBe(true);
    const till = people.find((person) => person.email === "cashier@enquiry.test")!;
    expect(till.receivesEnquiries).toBe(false);
    const changed = await request(h.http).patch(`/api/v1/memberships/${till.membershipId}`).set(auth(owner.token)).send({ receivesEnquiries: true }).expect(200);
    expect(changed.body.data.member.receivesEnquiries).toBe(true);
    // The cashier's session still works, and now shows enquiries.
    await request(h.http).get("/api/v1/enquiries").set(auth(cashier)).expect(200);
    await request(h.http).patch(`/api/v1/memberships/${till.membershipId}`).set(auth(owner.token)).send({ receivesEnquiries: false }).expect(200);
    await request(h.http).get("/api/v1/enquiries").set(auth(cashier)).expect(403);
  });

  it("forgets enquiries after 12 months", async () => {
    await h.client.query("UPDATE online_enquiries SET created_at = now() - interval '13 months' WHERE tenant_id = $1 AND name = 'Grace'", [owner.tenantId]);
    const items = (await request(h.http).get("/api/v1/enquiries?status=all").set(auth(owner.token))).body.data.items as { name: string }[];
    expect(items.map((item) => item.name)).not.toContain("Grace");
    const left = await h.client.query("SELECT count(*)::int AS n FROM online_enquiries WHERE name = 'Grace'");
    expect(left.rows[0]).toEqual({ n: 0 });
  });
});
