import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, shop, type Harness, type Shop } from "./test-support.js";

/**
 * ADR-077: every staff member has a shop or all shops (the first shop when nobody chose), staff can be invited by
 * WhatsApp number, and the owner moves anyone to another shop, another job, or both.
 */
describe("staff in one place", () => {
  let harness: Harness;
  let owner: Shop;
  let mainId: string;
  let marketId: string;
  const password = "LocalOnly!Passw0rd";

  beforeAll(async () => {
    harness = await boot();
    await harness.client.query(
      `UPDATE plans SET limits = jsonb_set(jsonb_set(jsonb_set(limits, '{max_branches}', '5'), '{max_staff}', '30'), '{max_devices}', '5')`,
    );
    owner = await shop(harness.http, "owner@staffplace.test", "Bisi Provisions");
    mainId = owner.branchId;
    marketId = (await request(harness.http).post("/api/v1/branches").set(auth(owner.token)).send({ name: "Market shop", businessId: owner.businessId }).expect(201)).body.data.branch.id;
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  const invite = (body: Record<string, unknown>, token = owner.token) => request(harness.http).post("/api/v1/invitations").set(auth(token)).send(body);
  const accept = (body: Record<string, unknown>) => request(harness.http).post("/api/v1/invitations/accept").send(body);
  const signIn = async (email: string) => (await request(harness.http).post("/api/v1/auth/login").send({ email, password }).expect(201)).body.data.accessToken as string;
  const change = (membershipId: string, body: Record<string, unknown>, token = owner.token) =>
    request(harness.http).patch(`/api/v1/memberships/${membershipId}`).set(auth(token)).send(body);
  const membershipOf = async (email: string) =>
    (
      await harness.client.query<{ id: string; role: string; branch_id: string | null; business_id: string | null }>(
        "SELECT m.id, m.role, m.branch_id, m.business_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND u.email = $2",
        [owner.tenantId, email],
      )
    ).rows[0];

  it("places an invitation in the first shop when no shop is chosen, in all shops when asked, or in the shop chosen", async () => {
    const first = await invite({ email: "first@staffplace.test", role: "SALES" }).expect(201);
    expect(first.body.data.invitation).toMatchObject({ businessId: owner.businessId, branchId: mainId });
    const all = await invite({ email: "all@staffplace.test", role: "MANAGER", branchId: null }).expect(201);
    expect(all.body.data.invitation).toMatchObject({ businessId: owner.businessId, branchId: null });
    const market = await invite({ email: "market@staffplace.test", role: "CASHIER", branchId: marketId }).expect(201);
    expect(market.body.data.invitation.branchId).toBe(marketId);
  });

  it("invites by WhatsApp number: a link for the owner's WhatsApp, and the person chooses their sign-in email", async () => {
    const sent = await invite({ phoneE164: "+2348031234567", role: "CASHIER", branchId: marketId }).expect(201);
    const invitation = sent.body.data.invitation;
    expect(invitation).toMatchObject({ email: null, phoneE164: "+2348031234567", branchId: marketId });
    expect(invitation.whatsApp.href).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/);
    const text = decodeURIComponent(invitation.whatsApp.href.split("?text=")[1]);
    expect(text).toContain("/invite?token=");
    const token = new URL(text.slice(text.indexOf("http"))).searchParams.get("token") as string;

    // The invite page asks for an email only for a WhatsApp invitation.
    expect((await request(harness.http).post("/api/v1/invitations/peek").send({ token }).expect(201)).body.data).toEqual({ needsEmail: true });
    const byEmail = await invite({ email: "peek@staffplace.test", role: "SALES" }).expect(201);
    expect((await request(harness.http).post("/api/v1/invitations/peek").send({ token: byEmail.body.data.invitation.token }).expect(201)).body.data).toEqual({ needsEmail: false });
    await request(harness.http).post("/api/v1/invitations/peek").send({ token: "not-a-real-invitation-token" }).expect(400);
    // Same number again while pending: send the first one again instead.
    await invite({ phoneE164: "+2348031234567", role: "CASHIER" }).expect(409);
    // No email given: asked for one.
    expect((await accept({ token, displayName: "Tunde", password }).expect(400)).body.error.code).toBe("EMAIL_REQUIRED");

    await accept({ token, displayName: "Tunde", password, email: "Tunde@Example.test" }).expect(201);
    const user = await harness.client.query<{ email_verified_at: string | null }>("SELECT email_verified_at FROM users WHERE email = 'tunde@example.test'");
    expect(user.rows).toEqual([{ email_verified_at: null }]);
    expect(await membershipOf("tunde@example.test")).toMatchObject({ role: "CASHIER", branch_id: marketId });
    // The link works once.
    await accept({ token, displayName: "Tunde", password, email: "again@example.test" }).expect(400);
  });

  it("asks for the password of an existing account before a WhatsApp invitation joins it", async () => {
    const other = await shop(harness.http, "kemi@elsewhere.test", "Kemi Stores");
    void other;
    const sent = await invite({ phoneE164: "+2348039998888", role: "SALES" }).expect(201);
    const text = decodeURIComponent(sent.body.data.invitation.whatsApp.href.split("?text=")[1]);
    const token = new URL(text.slice(text.indexOf("http"))).searchParams.get("token") as string;
    const wrong = await accept({ token, displayName: "Kemi", email: "kemi@elsewhere.test", password: "NotHerPassword!123" }).expect(400);
    expect(wrong.body.error.code).toBe("EXISTING_ACCOUNT");
    await accept({ token, displayName: "Kemi", email: "kemi@elsewhere.test", password }).expect(201);
    expect(await membershipOf("kemi@elsewhere.test")).toMatchObject({ role: "SALES", branch_id: mainId });
  });

  it("moves a person to another shop and job, signs them out, and records it", async () => {
    const sent = await invite({ email: "ada@staffplace.test", role: "CASHIER" }).expect(201);
    await accept({ token: sent.body.data.invitation.token, displayName: "Ada", password }).expect(201);
    const adaToken = await signIn("ada@staffplace.test");
    const ada = (await membershipOf("ada@staffplace.test"))!;

    const moved = await change(ada.id, { role: "SALES", branchId: marketId }).expect(200);
    expect(moved.body.data.member).toMatchObject({ role: "SALES", branchId: marketId, branchName: "Market shop", kind: "person" });
    expect(await membershipOf("ada@staffplace.test")).toMatchObject({ role: "SALES", branch_id: marketId });
    await request(harness.http).get("/api/v1/auth/me").set(auth(adaToken)).expect(401);
    const audit = await harness.client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = 'membership.changed' AND entity_id = $2", [owner.tenantId, ada.id]);
    expect(JSON.parse(audit.rows[0]?.metadata_json ?? "{}")).toEqual({ from: { role: "CASHIER", branchId: mainId }, to: { role: "SALES", branchId: marketId } });

    // Only the shop, then all shops.
    await change(ada.id, { branchId: null }).expect(200);
    expect(await membershipOf("ada@staffplace.test")).toMatchObject({ role: "SALES", branch_id: null });
  });

  it("keeps the rules: not the owner, not yourself, not above your own job, and a manager only moves shop staff in their shop", async () => {
    const ownerMembership = (await membershipOf("owner@staffplace.test"))!;
    await change(ownerMembership.id, { role: "MANAGER" }).expect(403);

    const sent = await invite({ email: "mgr@staffplace.test", role: "MANAGER", branchId: mainId }).expect(201);
    await accept({ token: sent.body.data.invitation.token, displayName: "Manager", password }).expect(201);
    const manager = await signIn("mgr@staffplace.test");
    const mgr = (await membershipOf("mgr@staffplace.test"))!;
    await change(mgr.id, { role: "ADMINISTRATOR" }, manager).expect(403);

    // A PIN staff member in the manager's shop.
    const pin = await request(harness.http)
      .post("/api/v1/staff")
      .set(auth(owner.token))
      .send({ displayName: "Chika", role: "SALES", branchId: mainId, pin: "4821" })
      .expect(201);
    const chika = pin.body.data.staff.id as string;
    await change(chika, { role: "CASHIER" }, manager).expect(200);
    await change(chika, { branchId: marketId }, manager).expect(403);
    await change(chika, { role: "ACCOUNTANT" }).expect(400);
    await change(chika, { role: "ADMINISTRATOR" }, manager).expect(403);

    // A manager cannot change people who sign in with their own email.
    const first = (await harness.client.query<{ id: string }>("SELECT id FROM memberships WHERE tenant_id = $1 AND role = 'SALES' AND user_id IN (SELECT id FROM users WHERE email = 'kemi@elsewhere.test')", [owner.tenantId])).rows[0]!;
    await change(first.id, { role: "CASHIER" }, manager).expect(403);
  });

  it("lets a PIN staff member work on every shop phone when set to all shops, pinned to that phone's shop", async () => {
    const created = await request(harness.http)
      .post("/api/v1/staff")
      .set(auth(owner.token))
      .send({ displayName: "Emeka", role: "SALES", branchId: null, pin: "7395" })
      .expect(201);
    expect(created.body.data.staff.branchId).toBeNull();
    const enrolled = await request(harness.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Market phone", branchId: marketId }).expect(201);
    const cookie = (enrolled.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_device="))!.split(";")[0] as string;
    const roster = await request(harness.http).get("/api/v1/shop/device").set("Cookie", cookie).expect(200);
    expect(roster.body.data.staff.map((item: { displayName: string }) => item.displayName)).toContain("Emeka");
    const login = await request(harness.http).post("/api/v1/shop/pin-login").set("Cookie", cookie).send({ staffId: created.body.data.staff.id, pin: "7395" }).expect(201);
    const session = (login.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_session="))!.split(";")[0] as string;
    const me = await request(harness.http).get("/api/v1/auth/me").set("Cookie", `${cookie}; ${session}`).expect(200);
    expect(me.body.data.tenant).toMatchObject({ branchId: marketId, membershipBranchId: marketId });
  });
});
