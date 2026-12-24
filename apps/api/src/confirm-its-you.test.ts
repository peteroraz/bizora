import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, product, shop, staff, type Harness, type Shop } from "./test-support.js";

// ADR-126: "Confirm it's you" before important actions, the owner told when someone else does one, and nobody
// approving what they asked for themselves.

describe("Confirm it's you (ADR-126)", () => {
  let h: Harness;
  let owner: Shop;
  let manager = "";
  let rice = "";

  const familyOf = async (token: string) => {
    const sid = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).sid as string;
    return (await h.client.query<{ family_id: string }>("SELECT family_id FROM sessions WHERE id = $1", [sid])).rows[0]!.family_id;
  };
  /** The sign-in began 30 minutes ago and nobody has opened the lock or confirmed since. */
  const stale = async (token: string) => {
    const family = await familyOf(token);
    await h.client.query(
      `INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, opened_at) SELECT $1, user_id, now() - interval '30 minutes', now() - interval '30 minutes' FROM sessions WHERE family_id = $1 LIMIT 1
       ON CONFLICT (family_id) DO UPDATE SET signed_in_at = EXCLUDED.signed_in_at, opened_at = EXCLUDED.opened_at`,
      [family],
    );
  };
  const confirm = (token: string) => request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(token)).send({ way: "password", password }).expect(200);
  const changePrice = (token: string, priceMinor: string, name = "Rice 50kg") =>
    request(h.http).patch(`/api/v1/products/${rice}`).set(auth(token)).send({ name, baseUnit: "bag", priceMinor, changeReason: "New supplier price" });
  const alerts = async () =>
    ((await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200)).body.data.items as { kind: string; actorName: string; data: { action: string; href: string } }[]).filter(
      (item) => item.kind === "owner.alert",
    );

  beforeAll(async () => {
    h = await boot();
    owner = await shop(h.http, "ada@confirm.test", "Ada Stores");
    manager = await staff(h.http, owner, "bola@confirm.test", "MANAGER");
    rice = await product(h.http, owner.token, "Rice 50kg", "4500000");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("lets an important action through within 2 minutes of signing in, and asks after that", async () => {
    expect((await changePrice(manager, "4600000")).status).toBe(200);
    await stale(manager);
    const asked = await changePrice(manager, "4700000").expect(428);
    expect(asked.body.error).toMatchObject({ code: "CONFIRM_ITS_YOU", message: "Confirm it's you to do this.", fieldErrors: [{ field: "action", message: "change_price" }] });
    // Nothing changed.
    expect((await request(h.http).get(`/api/v1/products/${rice}`).set(auth(owner.token)).expect(200)).body.data.product.priceMinor).toBe("4600000");
  });

  it("only asks when the price or cost changes, not the name", async () => {
    await stale(manager);
    await changePrice(manager, "4600000", "Rice 50kg bag").expect(200);
  });

  it("covers a short burst once confirmed, and the owner hears about it", async () => {
    await stale(manager);
    await confirm(manager);
    await changePrice(manager, "4700000").expect(200);
    await changePrice(manager, "4800000").expect(200);
    const [latest] = await alerts();
    expect(latest).toMatchObject({ actorName: "bola@confirm.test", data: { action: "change_price", href: `/app/stock/${rice}` } });
    expect(await alerts()).toHaveLength(3);
  });

  it("asks the owner too, but doesn't tell the owner about their own changes", async () => {
    const before = (await alerts()).length;
    await stale(owner.token);
    await changePrice(owner.token, "4900000").expect(428);
    await confirm(owner.token);
    await changePrice(owner.token, "4900000").expect(200);
    expect(await alerts()).toHaveLength(before);
  });

  it("guards staff, the business's payment words and downloads; approving tells nobody", async () => {
    await stale(owner.token);
    const invite = await request(h.http).post("/api/v1/invitations").set(auth(owner.token)).send({ email: "chidi@confirm.test", role: "SALES", businessId: owner.businessId, branchId: owner.branchId }).expect(428);
    expect(invite.body.error.fieldErrors[0].message).toBe("invite_staff");
    expect((await request(h.http).get("/api/v1/exports/business").set(auth(owner.token)).expect(428)).body.error.fieldErrors[0].message).toBe("download");
    // Changing the colours is not changing where customers pay.
    await request(h.http).patch("/api/v1/organizations/current/branding").set(auth(owner.token)).send({ primaryColor: "#0E7490" }).expect(200);
    await request(h.http).patch("/api/v1/organizations/current/branding").set(auth(owner.token)).send({ invoiceMessage: "Pay to 0123456789, GTBank" }).expect(428);
    await confirm(owner.token);
    await request(h.http).patch("/api/v1/organizations/current/branding").set(auth(owner.token)).send({ invoiceMessage: "Pay to 0123456789, GTBank" }).expect(200);
    // The check that comes before a download the browser fetches by itself.
    await request(h.http).post("/api/v1/auth/screen-lock/confirmed").set(auth(owner.token)).expect(200);
    await stale(owner.token);
    await request(h.http).post("/api/v1/auth/screen-lock/confirmed").set(auth(owner.token)).expect(428);
  });

  it("asks for the staff PIN on a shop phone, and only that", async () => {
    await confirm(owner.token);
    const made = await request(h.http).post("/api/v1/staff").set(auth(owner.token)).send({ displayName: "Emeka", role: "CASHIER", branchId: owner.branchId, pin: "7395" }).expect(201);
    const device = await request(h.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Counter phone", branchId: owner.branchId }).expect(201);
    const deviceCookie = (device.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_device="))!.split(";")[0] as string;
    const pin = await request(h.http).post("/api/v1/shop/pin-login").set("Cookie", deviceCookie).send({ staffId: made.body.data.staff.id, pin: "7395" }).expect(201);
    const session = (pin.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_session="))!.split(";")[0] as string;
    const phone = { Cookie: `${deviceCookie}; ${session}` };
    const access = session.split("=")[1]!;
    await stale(access);

    // The check before a download stands in for any important action a cashier may take on the phone.
    await request(h.http).post("/api/v1/auth/screen-lock/confirmed").set(phone).expect(428);
    expect((await request(h.http).get("/api/v1/auth/screen-lock").set(phone).expect(200)).body.data).toMatchObject({ applies: false, shopPhone: true });
    await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(phone).send({ way: "password", password }).expect(403);
    expect((await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(phone).send({ way: "staff_pin", pin: "1111" }).expect(400)).body.error.code).toBe("WRONG_UNLOCK");
    await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(phone).send({ way: "staff_pin", pin: "7395" }).expect(200);
    await request(h.http).post("/api/v1/auth/screen-lock/confirmed").set(phone).expect(200);
    // A staff PIN is not for a personal sign-in.
    await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(manager)).send({ way: "staff_pin", pin: "7395" }).expect(403);
  });
});

describe("nobody approves what they asked for themselves (ADR-126)", () => {
  let h: Harness;
  let owner: Shop;

  beforeAll(async () => {
    h = await boot();
    owner = await shop(h.http, "kemi@own.test", "Kemi Stores");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("refuses a store keeper's own delivery once they can approve, and the owner still can", async () => {
    const keeper = await staff(h.http, owner, "tunde@own.test", "INVENTORY");
    const rice = await product(h.http, owner.token, "Rice 50kg", "4500000");
    const asked = await request(h.http).post("/api/v1/stock/receive").set(auth(keeper)).send({ productId: rice, quantity: "2", unit: "bag", totalCostMinor: "7000000", paidFrom: "credit", supplier: "Dangote" }).expect(201);
    expect(asked.body.data.waiting).toBe(true);
    // The store keeper is made a manager, who can approve deliveries, but not this one: they asked for it.
    const membership = (await h.client.query<{ id: string }>("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'tunde@own.test'")).rows[0]!;
    await request(h.http).patch(`/api/v1/memberships/${membership.id}`).set(auth(owner.token)).send({ role: "MANAGER" }).expect(200);
    const promoted = (await request(h.http).post("/api/v1/auth/login").send({ email: "tunde@own.test", password }).expect(201)).body.data.accessToken as string;
    const refused = await request(h.http).post(`/api/v1/stock/requests/${asked.body.data.request.id}/approve`).set(auth(promoted)).send({}).expect(403);
    expect(refused.body.error).toMatchObject({ code: "OWN_REQUEST" });
    await request(h.http).post(`/api/v1/stock/requests/${asked.body.data.request.id}/approve`).set(auth(owner.token)).send({}).expect(200);
  });
});
