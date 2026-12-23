import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, shop, type Harness, type Shop } from "./test-support.js";

/**
 * ADR-122: staff with no email sign in with a username like ada@ngozi-fabrics and a temporary password, which they
 * replace at the first sign-in. The owner and administrators act at once; a manager's new login and a manager's
 * password reset wait for their approval.
 */
describe("staff who sign in with a username", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let handle: string;
  let manager: string;
  let administrator: string;
  const password = "LocalOnly!Passw0rd";
  const PHOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString("base64");

  const signIn = (email: string, pass = password) => request(h.http).post("/api/v1/auth/login").send({ email, password: pass });
  const create = (body: Record<string, unknown>, token = owner.token) => request(h.http).post("/api/v1/staff-logins").set(auth(token)).send(body);
  const first = (username: string, temporaryPassword: string, newPassword: string) => request(h.http).post("/api/v1/auth/first-password").send({ username, temporaryPassword, newPassword });
  const join = async (email: string, role: string) => {
    const sent = await request(h.http).post("/api/v1/invitations").set(auth(owner.token)).send({ email, role }).expect(201);
    await request(h.http).post("/api/v1/invitations/accept").send({ token: sent.body.data.invitation.token, displayName: role === "MANAGER" ? "Musa Manager" : "Amaka Admin", password }).expect(201);
    return (await signIn(email).expect(201)).body.data.accessToken as string;
  };
  const audit = async (action: string) => (await h.client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = $2 ORDER BY created_at", [owner.tenantId, action])).rows.map((row) => JSON.parse(row.metadata_json));

  beforeAll(async () => {
    h = await boot();
    await h.client.query(`UPDATE plans SET limits = jsonb_set(limits, '{max_staff}', '30')`);
    owner = await shop(h.http, "owner@logins.test", "Ngozi Fabrics");
    other = await shop(h.http, "owner@other-logins.test", "Other Fabrics");
    handle = (await h.client.query<{ handle: string }>("SELECT handle FROM organizations WHERE id = $1", [owner.tenantId])).rows[0]!.handle;
    manager = await join("musa@logins.test", "MANAGER");
    administrator = await join("amaka@logins.test", "ADMINISTRATOR");
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("makes a username from the first name, a temporary password and a WhatsApp message, and keeps the photo", async () => {
    const made = await create({ firstName: "Ada", surname: "Okafor", phoneE164: "+2348031234567", role: "CASHIER", photo: { mimeType: "image/jpeg", data: PHOTO } }).expect(201);
    const login = made.body.data.login;
    expect(login).toMatchObject({ username: `ada@${handle}`, waitingForApproval: false, link: expect.stringContaining(`/login?u=${encodeURIComponent(`ada@${handle}`)}`) });
    expect(login.temporaryPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(login.whatsAppHref).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/);
    const message = decodeURIComponent(login.whatsAppHref.split("text=")[1]);
    expect(message).toContain(`Username: ada@${handle}`);
    expect(message).toContain(`Temporary password: ${login.temporaryPassword}`);
    // The password is never kept in plain form.
    const stored = (await h.client.query("SELECT kind, email, password_hash, must_change_password, display_name, phone_e164 FROM users WHERE username = $1", [login.username])).rows[0];
    expect(stored).toMatchObject({ kind: "username", email: null, must_change_password: true, display_name: "Ada Okafor", phone_e164: "+2348031234567" });
    expect(stored.password_hash).not.toContain(login.temporaryPassword);

    const people = (await request(h.http).get("/api/v1/memberships").set(auth(owner.token)).expect(200)).body.data.items as { membershipId: string; kind: string; username: string; firstSignInWaiting: boolean; hasPhoto: boolean; status: string }[];
    expect(people.find((person) => person.membershipId === login.membershipId)).toMatchObject({ kind: "username", username: `ada@${handle}`, firstSignInWaiting: true, hasPhoto: true, status: "ACTIVE" });
    const photo = await request(h.http).get(`/api/v1/staff-logins/${login.membershipId}/photo`).set(auth(owner.token)).expect(200);
    expect(photo.headers["content-type"]).toBe("image/jpeg");
    await request(h.http).get(`/api/v1/staff-logins/${login.membershipId}/photo`).set(auth(other.token)).expect(404);

    // A second Ada gets the surname too, a third a number.
    expect((await create({ firstName: "Adá", surname: "Bello", phoneE164: "+2348031234568", role: "SALES" }).expect(201)).body.data.login.username).toBe(`ada.bello@${handle}`);
    expect((await create({ firstName: "Ada", surname: "Bello", phoneE164: "+2348031234569", role: "SALES" }).expect(201)).body.data.login.username).toBe(`ada2@${handle}`);
    expect(await audit("staff_login.created")).toContainEqual({ role: "CASHIER", username: `ada@${handle}`, waitingForApproval: false, photo: true });
  });

  it("asks for a new password at the first sign-in, then signs in with it", async () => {
    const login = (await create({ firstName: "Chidi", surname: "Eze", phoneE164: "+2348030000001", role: "INVENTORY" }).expect(201)).body.data.login;
    const asked = await signIn(login.username, login.temporaryPassword).expect(403);
    expect(asked.body.error).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });
    expect((await signIn(login.username, "wrong-password").expect(401)).body.error.message).toBe("Username or password is incorrect.");
    await first(login.username, login.temporaryPassword, "short").expect(400);
    await first(login.username, login.temporaryPassword, login.temporaryPassword).expect(400);
    const chosen = await first(login.username, login.temporaryPassword, "Chidi!Shop2026").expect(201);
    expect(chosen.body.data.tenant).toMatchObject({ tenantId: owner.tenantId, role: "INVENTORY" });
    // The temporary password no longer works, the new one does, whatever the letter case of the username.
    await signIn(login.username, login.temporaryPassword).expect(401);
    const back = await signIn(login.username.toUpperCase(), "Chidi!Shop2026").expect(201);
    const me = await request(h.http).get("/api/v1/auth/me").set(auth(back.body.data.accessToken)).expect(200);
    expect(me.body.data.user).toMatchObject({ kind: "username", username: login.username, email: null });
    await first(login.username, "Chidi!Shop2026", "Another!Shop2026").expect(409);
    // A username login has no account of its own: it cannot start a business or My Books.
    await request(h.http).post("/api/v1/spaces").set(auth(back.body.data.accessToken)).send({ name: "Mine", type: "personal_budget", currency: "NGN" }).expect((res) => expect([401, 403, 404]).toContain(res.status));
  });

  it("stops a temporary password after 7 days, and a removed person's login", async () => {
    const login = (await create({ firstName: "Funmi", surname: "Ade", phoneE164: "+2348030000002", role: "SALES" }).expect(201)).body.data.login;
    await h.client.query("UPDATE users SET temporary_password_expires_at = now() - interval '1 minute' WHERE username = $1", [login.username]);
    expect((await signIn(login.username, login.temporaryPassword).expect(401)).body.error.code).toBe("PASSWORD_EXPIRED");
    await first(login.username, login.temporaryPassword, "Funmi!Shop2026").expect(401);
    // A reset by the owner gives a fresh one at once.
    const reset = (await request(h.http).post(`/api/v1/staff-logins/${login.membershipId}/reset`).set(auth(owner.token)).expect(200)).body.data.login;
    expect(reset).toMatchObject({ waitingForApproval: false, username: login.username });
    await first(login.username, reset.temporaryPassword, "Funmi!Shop2026").expect(201);

    await request(h.http).post(`/api/v1/memberships/${login.membershipId}/remove`).set(auth(owner.token)).send({}).expect(200);
    expect((await signIn(login.username, "Funmi!Shop2026").expect(403)).body.error).toMatchObject({ code: "ACCESS_ENDED" });
  });

  it("holds a manager's new login until the owner or an administrator approves it, and tells each side", async () => {
    const before = (await request(h.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff as number;
    const asked = (await create({ firstName: "Grace", surname: "Obi", phoneE164: "+2348030000003", role: "CASHIER" }, manager).expect(201)).body.data.login;
    expect(asked).toMatchObject({ username: `grace@${handle}`, waitingForApproval: true, expiresAt: null });
    // It holds its place on the plan, so approving it never goes over.
    expect((await request(h.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff).toBe(before + 1);
    expect((await signIn(asked.username, asked.temporaryPassword).expect(403)).body.error.code).toBe("LOGIN_WAITING");
    await first(asked.username, asked.temporaryPassword, "Grace!Shop2026").expect(403);

    const told = await h.client.query<{ role: string }>("SELECT m.role FROM notifications n JOIN memberships m ON m.id = n.membership_id WHERE n.tenant_id = $1 AND n.kind = 'staff.login_waiting' ORDER BY m.role", [owner.tenantId]);
    expect(told.rows.map((row) => row.role)).toEqual(["ADMINISTRATOR", "OWNER"]);
    await request(h.http).get("/api/v1/staff-logins/requests").set(auth(manager)).expect(403);
    const waiting = (await request(h.http).get("/api/v1/staff-logins/requests").set(auth(owner.token)).expect(200)).body.data.items;
    expect(waiting).toEqual([expect.objectContaining({ kind: "create", name: "Grace Obi", username: asked.username, role: "CASHIER", requestedBy: "Musa Manager" })]);
    await request(h.http).post(`/api/v1/staff-logins/requests/${waiting[0].id}/approve`).set(auth(manager)).expect(403);

    // An administrator approves; the manager hears it; the login now works.
    await request(h.http).post(`/api/v1/staff-logins/requests/${waiting[0].id}/approve`).set(auth(administrator)).expect(200);
    await request(h.http).post(`/api/v1/staff-logins/requests/${waiting[0].id}/approve`).set(auth(owner.token)).expect(409);
    expect((await h.client.query("SELECT n.kind FROM notifications n JOIN memberships m ON m.id = n.membership_id JOIN users u ON u.id = m.user_id WHERE u.email = 'musa@logins.test'")).rows).toEqual([{ kind: "staff.login_approved" }]);
    expect((await signIn(asked.username, asked.temporaryPassword).expect(403)).body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
    await first(asked.username, asked.temporaryPassword, "Grace!Shop2026").expect(201);
  });

  it("frees the place of a refused login, and never lets a manager make or reset a job at their level", async () => {
    const asked = (await create({ firstName: "Hassan", surname: "Bala", phoneE164: "+2348030000004", role: "SALES" }, manager).expect(201)).body.data.login;
    const before = (await request(h.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff as number;
    const [request_] = (await request(h.http).get("/api/v1/staff-logins/requests").set(auth(owner.token)).expect(200)).body.data.items;
    await request(h.http).post(`/api/v1/staff-logins/requests/${request_.id}/refuse`).set(auth(owner.token)).expect(200);
    expect((await request(h.http).get("/api/v1/plan").set(auth(owner.token)).expect(200)).body.data.usage.max_staff).toBe(before - 1);
    expect((await signIn(asked.username, asked.temporaryPassword).expect(403)).body.error.code).toBe("ACCESS_ENDED");

    await create({ firstName: "Iyke", surname: "Obi", phoneE164: "+2348030000005", role: "ADMINISTRATOR" }, manager).expect(403);
    const peer = (await create({ firstName: "Jide", surname: "Ola", phoneE164: "+2348030000006", role: "MANAGER" }).expect(201)).body.data.login;
    await request(h.http).post(`/api/v1/staff-logins/${peer.membershipId}/reset`).set(auth(manager)).expect(403);
    // Another business never reaches them.
    await request(h.http).post(`/api/v1/staff-logins/${peer.membershipId}/reset`).set(auth(other.token)).expect(404);
  });

  it("holds a manager's password reset: the old password works until it is approved", async () => {
    const login = (await create({ firstName: "Kemi", surname: "Ade", phoneE164: "+2348030000007", role: "CASHIER" }).expect(201)).body.data.login;
    await first(login.username, login.temporaryPassword, "Kemi!Shop2026").expect(201);
    const kemi = (await signIn(login.username, "Kemi!Shop2026").expect(201)).body.data.accessToken as string;

    const reset = (await request(h.http).post(`/api/v1/staff-logins/${login.membershipId}/reset`).set(auth(manager)).expect(200)).body.data.login;
    expect(reset.waitingForApproval).toBe(true);
    await request(h.http).post(`/api/v1/staff-logins/${login.membershipId}/reset`).set(auth(manager)).expect(409);
    await signIn(login.username, "Kemi!Shop2026").expect(201);
    await signIn(login.username, reset.temporaryPassword).expect(401);

    const [waiting] = (await request(h.http).get("/api/v1/staff-logins/requests").set(auth(owner.token)).expect(200)).body.data.items;
    expect(waiting).toMatchObject({ kind: "reset", username: login.username });
    await request(h.http).post(`/api/v1/staff-logins/requests/${waiting.id}/approve`).set(auth(owner.token)).expect(200);
    // The old password stops, anyone signed in with it is signed out, and the new temporary one asks for a new password.
    await signIn(login.username, "Kemi!Shop2026").expect(401);
    await request(h.http).get("/api/v1/auth/me").set(auth(kemi)).expect(401);
    expect((await signIn(login.username, reset.temporaryPassword).expect(403)).body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect(await audit("staff_login.approved")).toContainEqual(expect.objectContaining({ kind: "reset" }));
  });
});
