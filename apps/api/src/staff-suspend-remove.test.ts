import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, shop, type Harness, type Shop } from "./test-support.js";

/**
 * ADR-098: the owner (and whoever may manage them) suspends, switches back on, or removes staff, whether they sign in
 * with their own email, joined by a WhatsApp invitation, or use a PIN on the shop phone. Their records stay.
 */
describe("suspend and remove staff", () => {
  let harness: Harness;
  let owner: Shop;
  const password = "LocalOnly!Passw0rd";

  beforeAll(async () => {
    harness = await boot();
    await harness.client.query(`UPDATE plans SET limits = jsonb_set(jsonb_set(limits, '{max_staff}', '30'), '{max_devices}', '5')`);
    owner = await shop(harness.http, "owner@suspend.test", "Ngozi Fabrics");
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  const invite = (body: Record<string, unknown>, token = owner.token) => request(harness.http).post("/api/v1/invitations").set(auth(token)).send(body);
  const accept = (body: Record<string, unknown>) => request(harness.http).post("/api/v1/invitations/accept").send(body);
  const signIn = (email: string) => request(harness.http).post("/api/v1/auth/login").send({ email, password });
  const act = (membershipId: string, action: string, body: Record<string, unknown> = {}, token = owner.token) =>
    request(harness.http).post(`/api/v1/memberships/${membershipId}/${action}`).set(auth(token)).send(body);
  const people = async () => (await request(harness.http).get("/api/v1/memberships").set(auth(owner.token)).expect(200)).body.data.items as { membershipId: string; email: string | null; displayName: string | null; status: string }[];
  const join = async (email: string, role: string, name: string) => {
    const sent = await invite({ email, role }).expect(201);
    await accept({ token: sent.body.data.invitation.token, displayName: name, password }).expect(201);
    const row = await harness.client.query<{ id: string }>("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND u.email = $2", [owner.tenantId, email]);
    return row.rows[0]!.id;
  };
  const audit = async (action: string, entityId: string) =>
    (await harness.client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = $2 AND entity_id = $3", [owner.tenantId, action, entityId])).rows.map((row) => JSON.parse(row.metadata_json));

  it("suspends someone who signs in with email: signed out at once, cannot get in, shown as suspended, and back on later", async () => {
    const ada = await join("ada@suspend.test", "CASHIER", "Ada");
    const adaToken = (await signIn("ada@suspend.test").expect(201)).body.data.accessToken as string;

    const suspended = await act(ada, "suspend", { reason: "On leave until January" }).expect(200);
    expect(suspended.body.data.member).toMatchObject({ membershipId: ada, status: "INACTIVE" });
    await request(harness.http).get("/api/v1/auth/me").set(auth(adaToken)).expect(401);
    // Signing in again is refused, saying why.
    const again = await signIn("ada@suspend.test").expect(403);
    expect(again.body.error).toMatchObject({ code: "ACCESS_SUSPENDED", message: "Your access to this business is suspended. Ask the owner to switch you back on." });
    expect((await people()).find((person) => person.membershipId === ada)?.status).toBe("INACTIVE");
    expect(await audit("membership.suspended", ada)).toEqual([{ name: "Ada", kind: "person", role: "CASHIER", from: "ACTIVE", to: "INACTIVE", reason: "On leave until January" }]);

    await act(ada, "suspend").expect(409);
    await invite({ email: "ada@suspend.test", role: "CASHIER" }).expect(409);
    const back = await act(ada, "reactivate").expect(200);
    expect(back.body.data.member.status).toBe("ACTIVE");
    expect((await signIn("ada@suspend.test").expect(201)).body.data.tenant).toMatchObject({ tenantId: owner.tenantId });
    await act(ada, "reactivate").expect(409);
  });

  it("removes someone: they leave the list and the plan's count, cannot sign in here, and keep their past records", async () => {
    const bayo = await join("bayo@suspend.test", "SALES", "Bayo");
    const before = (await request(harness.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff as number;
    const removed = await act(bayo, "remove", { reason: "Left the business" }).expect(200);
    expect(removed.body.data.member.status).toBe("REMOVED");
    expect((await people()).some((person) => person.membershipId === bayo)).toBe(false);
    expect((await request(harness.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff).toBe(before - 1);
    // They can still sign in to their own account (ADR-106), but it holds no business: theirs is closed to them.
    const gone = (await signIn("bayo@suspend.test").expect(201)).body.data;
    expect(gone).toMatchObject({ tenant: null, workspaces: [], needsOrganizationSetup: true });
    await request(harness.http).get("/api/v1/auth/me").set(auth(gone.accessToken as string)).expect(401);
    // The membership row stays, so sales they made still name them.
    expect((await harness.client.query("SELECT status FROM memberships WHERE id = $1", [bayo])).rows).toEqual([{ status: "REMOVED" }]);
    expect(await audit("membership.removed", bayo)).toEqual([{ name: "Bayo", kind: "person", role: "SALES", from: "ACTIVE", to: "REMOVED", reason: "Left the business" }]);
    // Gone: no more changes, and no switching back on.
    await act(bayo, "reactivate").expect(404);
    await request(harness.http).patch(`/api/v1/memberships/${bayo}`).set(auth(owner.token)).send({ role: "CASHIER" }).expect(404);
  });

  it("brings a removed person back only by a new invitation, on their old membership with the new job", async () => {
    const cy = await join("cy@suspend.test", "SALES", "Cy");
    await act(cy, "remove").expect(200);
    const sent = await invite({ email: "cy@suspend.test", role: "MANAGER" }).expect(201);
    // They already have an account: they join with its password.
    await accept({ token: sent.body.data.invitation.token, displayName: "Cy", password }).expect(201);
    expect((await harness.client.query("SELECT id, role, status FROM memberships WHERE tenant_id = $1 AND user_id = (SELECT id FROM users WHERE email = 'cy@suspend.test')", [owner.tenantId])).rows).toEqual([{ id: cy, role: "MANAGER", status: "ACTIVE" }]);
  });

  it("does the same for staff who joined by a WhatsApp invitation", async () => {
    const sent = await invite({ phoneE164: "+2348035556666", role: "CASHIER" }).expect(201);
    const text = decodeURIComponent(sent.body.data.invitation.whatsApp.href.split("?text=")[1]);
    const token = new URL(text.slice(text.indexOf("http"))).searchParams.get("token") as string;
    await accept({ token, displayName: "Dayo", password, email: "dayo@suspend.test" }).expect(201);
    const dayo = (await harness.client.query<{ id: string }>("SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'dayo@suspend.test'")).rows[0]!.id;
    await act(dayo, "suspend").expect(200);
    await act(dayo, "remove").expect(200);
    expect((await people()).some((person) => person.membershipId === dayo)).toBe(false);
  });

  it("suspends and removes PIN staff: off the shop phone at once, and gone from the Staff list when removed", async () => {
    const created = await request(harness.http).post("/api/v1/staff").set(auth(owner.token)).send({ displayName: "Emeka", role: "SALES", branchId: owner.branchId, pin: "7395" }).expect(201);
    const emeka = created.body.data.staff.id as string;
    const enrolled = await request(harness.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Counter phone", branchId: owner.branchId }).expect(201);
    const cookie = (enrolled.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_device="))!.split(";")[0] as string;
    const roster = async () => ((await request(harness.http).get("/api/v1/shop/device").set("Cookie", cookie).expect(200)).body.data.staff as { displayName: string }[]).map((item) => item.displayName);
    expect(await roster()).toContain("Emeka");

    await act(emeka, "suspend").expect(200);
    expect(await roster()).not.toContain("Emeka");
    await request(harness.http).post("/api/v1/shop/pin-login").set("Cookie", cookie).send({ staffId: emeka, pin: "7395" }).expect((response) => expect(response.status).toBeGreaterThanOrEqual(400));
    await act(emeka, "reactivate").expect(200);
    expect(await roster()).toContain("Emeka");

    await act(emeka, "remove").expect(200);
    expect(await roster()).not.toContain("Emeka");
    const staffList = (await request(harness.http).get("/api/v1/staff").set(auth(owner.token)).expect(200)).body.data.items as { id: string }[];
    expect(staffList.some((item) => item.id === emeka)).toBe(false);
    await request(harness.http).post(`/api/v1/staff/${emeka}/reactivate`).set(auth(owner.token)).expect(404);
  });

  it("keeps the rules: not the owner, not yourself, not above your own job, and a manager only shop staff of their shop", async () => {
    const ownerMembership = (await harness.client.query<{ id: string }>("SELECT id FROM memberships WHERE tenant_id = $1 AND role = 'OWNER'", [owner.tenantId])).rows[0]!.id;
    await act(ownerMembership, "suspend").expect(403);
    await act(ownerMembership, "remove").expect(403);

    const admin = await join("admin@suspend.test", "ADMINISTRATOR", "Admin");
    const adminToken = (await signIn("admin@suspend.test").expect(201)).body.data.accessToken as string;
    await act(admin, "suspend", {}, adminToken).expect(403);
    await act(ownerMembership, "remove", {}, adminToken).expect(403);

    const manager = await join("mgr@suspend.test", "MANAGER", "Manager");
    const managerToken = (await signIn("mgr@suspend.test").expect(201)).body.data.accessToken as string;
    // A manager manages shop staff, not people who sign in with their own email, and no one above them.
    const cashier = await join("cash@suspend.test", "CASHIER", "Cash");
    await act(cashier, "suspend", {}, managerToken).expect(403);
    await act(admin, "remove", {}, managerToken).expect(403);
    const pin = await request(harness.http).post("/api/v1/staff").set(auth(owner.token)).send({ displayName: "Femi", role: "CASHIER", branchId: owner.branchId, pin: "2468" }).expect(201);
    await act(pin.body.data.staff.id, "suspend", {}, managerToken).expect(200);
    void manager;

    await act(cashier, "pause").expect(404);
    await act(cashier, "remove", { reason: "x".repeat(201) }).expect(400);
  });

  it("does not switch someone back on beyond the plan's staff limit", async () => {
    const gina = await join("gina@suspend.test", "SALES", "Gina");
    await act(gina, "suspend").expect(200);
    const usage = (await request(harness.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff as number;
    await harness.client.query(`UPDATE plans SET limits = jsonb_set(limits, '{max_staff}', $1::text::jsonb)`, [String(usage)]);
    const refused = await act(gina, "reactivate").expect((response) => expect(response.status).toBeGreaterThanOrEqual(400));
    expect(refused.body.error.code).toMatch(/LIMIT/);
    await harness.client.query(`UPDATE plans SET limits = jsonb_set(limits, '{max_staff}', '30')`);
  });
});
