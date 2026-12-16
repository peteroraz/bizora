import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, shop, type Harness, type Shop } from "./test-support.js";

/** ADR-106: a person can have an account without a business, ready for My Books and Cooperatives. */
describe("accounts without a business (ADR-106)", () => {
  let h: Harness;
  let owner: Shop;

  beforeAll(async () => {
    h = await boot();
    owner = await shop(h.http, "owner@accounts.test", "Accounts Stores");
    await h.client.query(`UPDATE plans SET limits = jsonb_set(jsonb_set(limits, '{max_staff}', '30'), '{max_devices}', '5')`);
  });

  afterAll(async () => {
    await h.close();
  });

  const register = (body: object) => request(h.http).post("/api/v1/auth/register").send({ password, displayName: "Ngozi", acceptTerms: true, ...body });
  const count = async (table: string) => Number((await h.client.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`)).rows[0]!.n);

  it("signs someone up for My Books without making a business", async () => {
    const before = { organizations: await count("organizations"), memberships: await count("memberships") };
    const response = await register({ email: "ngozi@accounts.test", intent: "my_books" }).expect(201);
    expect(response.body.data).toMatchObject({ tenant: null, workspaces: [], needsOrganizationSetup: false, signupIntent: "my_books" });
    expect(response.body.data.accessToken).toEqual(expect.any(String));
    expect(await count("organizations")).toBe(before.organizations);
    expect(await count("memberships")).toBe(before.memberships);
    const user = (await h.client.query("SELECT signup_intent FROM users WHERE email = 'ngozi@accounts.test'")).rows[0];
    expect(user).toEqual({ signup_intent: "my_books" });
    const terms = (await h.client.query("SELECT tenant_id, method FROM terms_acceptances t JOIN users u ON u.id = t.user_id WHERE u.email = 'ngozi@accounts.test'")).rows;
    expect(terms).toEqual([{ tenant_id: null, method: "sign_up" }]);
    // Their email is checked like anyone else's.
    expect(h.email.delivered.some((mail) => mail.to === "ngozi@accounts.test")).toBe(true);
  });

  it("still needs a business name and country to sign up a business", async () => {
    const missing = await register({ email: "nobiz@accounts.test" }).expect(400);
    expect(JSON.stringify(missing.body)).toContain("Enter your business name.");
    await register({ email: "nobiz@accounts.test", intent: "business", organizationName: "Shop" }).expect(400);
    await register({ email: "groups@accounts.test", intent: "groups" }).expect(201);
    await register({ email: "groups@accounts.test", intent: "groups" }).expect(409);
  });

  it("refuses business routes to a sign-in without a business, and shows the account", async () => {
    const token = (await request(h.http).post("/api/v1/auth/login").send({ email: "ngozi@accounts.test", password }).expect(201)).body.data
      .accessToken as string;
    for (const path of ["/api/v1/auth/me", "/api/v1/customers", "/api/v1/products", "/api/v1/sales", "/api/v1/plan"]) {
      await request(h.http).get(path).set(auth(token)).expect(401);
    }
    await request(h.http).post("/api/v1/sync/push").set(auth(token)).send({ operations: [] }).expect(401);
    const account = await request(h.http).get("/api/v1/auth/account").set(auth(token)).expect(200);
    expect(account.body.data).toMatchObject({ user: { email: "ngozi@accounts.test", displayName: "Ngozi" }, signupIntent: "my_books", workspaces: [] });
    // Someone with a business sees their business in the same place.
    const mine = await request(h.http).get("/api/v1/auth/account").set(auth(owner.token)).expect(200);
    expect(mine.body.data.workspaces).toEqual([expect.objectContaining({ organizationId: owner.tenantId })]);
    await request(h.http).get("/api/v1/auth/account").expect(401);
  });

  it("signs in with a password and is offered a business, which works at once", async () => {
    const signedIn = await request(h.http).post("/api/v1/auth/login").send({ email: "ngozi@accounts.test", password }).expect(201);
    expect(signedIn.body.data).toMatchObject({ needsOrganizationSetup: true, tenant: null, signupIntent: "my_books" });
    const token = signedIn.body.data.accessToken as string;
    const created = await request(h.http)
      .post("/api/v1/auth/organization")
      .set(auth(token))
      .send({ organizationName: "Ngozi Fabrics", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" })
      .expect(201);
    const businessToken = created.body.data.accessToken as string;
    const me = await request(h.http).get("/api/v1/auth/me").set(auth(businessToken)).expect(200);
    expect(me.body.data.organization.name).toBe("Ngozi Fabrics");
    // From now on a password sign-in goes straight into the business, as before.
    const again = await request(h.http).post("/api/v1/auth/login").send({ email: "ngozi@accounts.test", password }).expect(201);
    expect(again.body.data.tenant).toMatchObject({ tenantId: me.body.data.tenant.tenantId });
  });

  it("refuses the account page to shop staff signed in with a PIN", async () => {
    const staff = await request(h.http).post("/api/v1/staff").set(auth(owner.token)).send({ displayName: "Emeka", role: "SALES", branchId: owner.branchId, pin: "7395" }).expect(201);
    const device = await request(h.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Counter phone", branchId: owner.branchId }).expect(201);
    const cookie = (device.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_device="))!.split(";")[0] as string;
    const pin = await request(h.http).post("/api/v1/shop/pin-login").set("Cookie", cookie).send({ staffId: staff.body.data.staff.id, pin: "7395" }).expect(201);
    const session = (pin.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_session="))!.split(";")[0] as string;
    // The PIN session works for the shop (so the check below is not just a bad token), but not for an account page.
    await request(h.http).get("/api/v1/auth/me").set("Cookie", `${cookie}; ${session}`).expect(200);
    await request(h.http).get("/api/v1/auth/account").set("Cookie", `${cookie}; ${session}`).expect(403);
  });
});
