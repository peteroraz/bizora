import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, shop, staff, type Harness, type Shop } from "./test-support.js";

// ADR-125: the Bukzora screen lock, and signing out one sign-in from another device.

describe("the Bukzora screen lock (ADR-125)", () => {
  let h: Harness;
  let owner: Shop;
  let manager = "";
  let books = "";
  let booksRefresh = "";

  const status = async (token: string) => (await request(h.http).get("/api/v1/auth/screen-lock").set(auth(token)).expect(200)).body.data;
  const lock = (token: string) => request(h.http).post("/api/v1/auth/screen-lock/lock").set(auth(token)).expect(200);
  const unlock = (token: string, body: Record<string, unknown>) => request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(token)).send(body);
  const familyOf = async (token: string) => {
    const sid = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).sid as string;
    return (await h.client.query<{ family_id: string }>("SELECT family_id FROM sessions WHERE id = $1", [sid])).rows[0]!.family_id;
  };
  /** The sign-in began half an hour ago and the lock was last opened 20 minutes ago: no longer fresh. */
  const stale = async (token: string) => {
    const family = await familyOf(token);
    await h.client.query(
      `INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, opened_at) SELECT $1, user_id, now() - interval '30 minutes', now() - interval '20 minutes' FROM sessions WHERE family_id = $1 LIMIT 1
       ON CONFLICT (family_id) DO UPDATE SET signed_in_at = EXCLUDED.signed_in_at, opened_at = EXCLUDED.opened_at`,
      [family],
    );
  };

  beforeAll(async () => {
    h = await boot();
    owner = await shop(h.http, "ada@lock.test", "Ada Stores");
    manager = await staff(h.http, owner, "bola@lock.test", "MANAGER");
    const registered = await request(h.http).post("/api/v1/auth/register").send({ email: "chidi@lock.test", password, displayName: "Chidi Eze", intent: "my_books" }).expect(201);
    books = registered.body.data.accessToken;
    booksRefresh = registered.body.data.refreshToken;
  }, 60_000);

  afterAll(async () => {
    await h?.close();
  });

  it("starts open, at 5 minutes, with nothing set up; a new sign-in is fresh enough to set things up", async () => {
    expect(await status(owner.token)).toMatchObject({ applies: true, locked: false, minutes: 5, setBy: "business", method: "any", hasPin: false, hasPassword: true, passkeys: [], triesLeft: 5, fresh: true });
    expect(await status(books)).toMatchObject({ locked: false, minutes: 5, setBy: "person", method: "any" });
  });

  it("refuses everything but opening the lock or signing out while locked, renewed passes included", async () => {
    await lock(books);
    await request(h.http).get("/api/v1/auth/account").set(auth(books)).expect(423);
    await request(h.http).get("/api/v1/spaces").set(auth(books)).expect(423);
    // Setting up a PIN is not opening the lock.
    await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(books)).send({ pin: "2580" }).expect(423);
    expect((await status(books)).locked).toBe(true);
    // A renewed pass is the same sign-in, so it is still locked.
    const renewed = (await request(h.http).post("/api/v1/auth/refresh").send({ refreshToken: booksRefresh }).expect(201)).body.data;
    books = renewed.accessToken;
    booksRefresh = renewed.refreshToken;
    await request(h.http).get("/api/v1/auth/account").set(auth(books)).expect(423);

    const wrong = await unlock(books, { way: "password", password: "not-it" }).expect(400);
    expect(wrong.body.error).toMatchObject({ code: "WRONG_UNLOCK", message: "That password is wrong. 4 tries left." });
    expect((await status(books)).triesLeft).toBe(4);
    await unlock(books, { way: "password", password }).expect(200);
    await request(h.http).get("/api/v1/auth/account").set(auth(books)).expect(200);
    expect(await status(books)).toMatchObject({ locked: false, triesLeft: 5 });
  });

  it("sets a Bukzora PIN that opens the lock, refusing easy ones", async () => {
    for (const weak of ["123", "0000", "1234", "98765", "12a4"]) {
      await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(owner.token)).send({ pin: weak }).expect(400);
    }
    expect((await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(owner.token)).send({ pin: "2580" }).expect(200)).body.data.hasPin).toBe(true);
    await lock(owner.token);
    await request(h.http).get("/api/v1/products").set(auth(owner.token)).expect(423);
    await unlock(owner.token, { way: "pin", pin: "1111" }).expect(400);
    await unlock(owner.token, { way: "pin", pin: "2580" }).expect(200);
    await request(h.http).get("/api/v1/products").set(auth(owner.token)).expect(200);
    const events = await h.client.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE actor_user_id = $1 AND action LIKE 'identity.%' AND action NOT IN ('identity.login', 'identity.registered') ORDER BY created_at",
      [owner.userId],
    );
    expect(events.rows.map((row) => row.action)).toEqual(expect.arrayContaining(["identity.unlock_pin_set", "identity.screen_locked", "identity.screen_unlock_failed", "identity.screen_unlocked"]));
  });

  it("asks for the password to change the PIN once the sign-in is no longer fresh, so a passer-by can't set their own", async () => {
    await stale(owner.token);
    expect((await status(owner.token)).fresh).toBe(false);
    const refused = await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(owner.token)).send({ pin: "4826" }).expect(403);
    expect(refused.body.error).toMatchObject({ code: "CONFIRM_NEEDED", message: "Type your password to do this." });
    await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(owner.token)).send({ pin: "4826", password: "wrong" }).expect(403);
    await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(owner.token)).send({ pin: "4826", password }).expect(200);
    // Opening the lock is proof too, for 5 minutes.
    await stale(owner.token);
    await unlock(owner.token, { way: "pin", pin: "4826" }).expect(200);
    expect((await status(owner.token)).fresh).toBe(true);
    await request(h.http).post("/api/v1/auth/screen-lock/pin/remove").set(auth(owner.token)).send({}).expect(200);
    expect((await status(owner.token)).hasPin).toBe(false);
  });

  it("follows the business's rule: minutes and how to open, set only by the owner or an administrator", async () => {
    await request(h.http).put("/api/v1/organizations/current/screen-lock").set(auth(manager)).send({ minutes: 10, method: "passkey" }).expect(403);
    await request(h.http).put("/api/v1/organizations/current/screen-lock").set(auth(owner.token)).send({ minutes: 31, method: "passkey" }).expect(400);
    await request(h.http).put("/api/v1/organizations/current/screen-lock").set(auth(owner.token)).send({ minutes: 10, method: "passkey" }).expect(200);
    expect((await request(h.http).get("/api/v1/organizations/current/screen-lock").set(auth(manager)).expect(200)).body.data).toEqual({ minutes: 10, method: "passkey" });
    expect(await status(manager)).toMatchObject({ minutes: 10, method: "passkey", setBy: "business" });

    // Fingerprint or face only: a PIN won't open it, the password still does, so nobody is shut out.
    await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(manager)).send({ pin: "3691" }).expect(200);
    await lock(manager);
    expect((await unlock(manager, { way: "pin", pin: "3691" }).expect(403)).body.error.code).toBe("UNLOCK_METHOD");
    expect((await request(h.http).post("/api/v1/auth/screen-lock/unlock/options").set(auth(manager)).expect(404)).body.error.code).toBe("NO_PASSKEY");
    await unlock(manager, { way: "password", password }).expect(200);

    await request(h.http).put("/api/v1/organizations/current/screen-lock").set(auth(owner.token)).send({ minutes: 5, method: "pin" }).expect(200);
    expect((await request(h.http).post("/api/v1/auth/screen-lock/unlock/options").set(auth(manager)).expect(403)).body.error.code).toBe("UNLOCK_METHOD");
    await request(h.http).put("/api/v1/organizations/current/screen-lock").set(auth(owner.token)).send({ minutes: 5, method: "any" }).expect(200);
    const rule = await h.client.query<{ action: string; metadata_json: string }>("SELECT action, metadata_json FROM audit_events WHERE action = 'organization.screen_lock_rule' ORDER BY created_at");
    expect(rule.rows).toHaveLength(3);
    expect(JSON.parse(rule.rows[0]!.metadata_json)).toEqual({ before: { minutes: 5, method: "any" }, after: { minutes: 10, method: "passkey" } });
  });

  it("ends the sign-in after 5 wrong tries in a row", async () => {
    const login = (await request(h.http).post("/api/v1/auth/login").send({ email: "bola@lock.test", password }).expect(201)).body.data.accessToken as string;
    await lock(login);
    for (let tries = 1; tries < 5; tries += 1) await unlock(login, { way: "pin", pin: "0001" }).expect(400);
    expect((await unlock(login, { way: "pin", pin: "0001" }).expect(401)).body.error).toMatchObject({ code: "TOO_MANY_TRIES" });
    await request(h.http).get("/api/v1/auth/screen-lock").set(auth(login)).expect(401);
    // Other sign-ins of the same person go on.
    await request(h.http).get("/api/v1/auth/screen-lock").set(auth(manager)).expect(200);
  });

  it("carries a sign-in's start into the business it moves to, so switching doesn't make it fresh", async () => {
    const preauth = (await request(h.http).post("/api/v1/auth/login").send({ email: "chidi@lock.test", password }).expect(201)).body.data.accessToken as string;
    await stale(preauth);
    const made = await request(h.http)
      .post("/api/v1/auth/organization")
      .set(auth(preauth))
      .send({ organizationName: "Chidi Ventures", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" })
      .expect(201);
    const inBusiness = made.body.data.accessToken as string;
    expect(await familyOf(inBusiness)).not.toBe(await familyOf(preauth));
    expect((await status(inBusiness)).fresh).toBe(false);
    await request(h.http).put("/api/v1/auth/screen-lock/pin").set(auth(inBusiness)).send({ pin: "7531" }).expect(403);
  });

  it("signs out one sign-in from another device, but not the one in use", async () => {
    const phone = (await request(h.http).post("/api/v1/auth/login").send({ email: "ada@lock.test", password }).expect(201)).body.data.accessToken as string;
    const security = (await request(h.http).get("/api/v1/auth/security").set(auth(owner.token)).expect(200)).body.data;
    const other = security.sessions.find((session: { current: boolean }) => !session.current);
    const mine = security.sessions.find((session: { current: boolean }) => session.current);
    await request(h.http).post(`/api/v1/auth/sessions/${mine.id}/revoke`).set(auth(owner.token)).expect(400);
    await request(h.http).post(`/api/v1/auth/sessions/${other.id}/revoke`).set(auth(manager)).expect(404);
    await request(h.http).post(`/api/v1/auth/sessions/${other.id}/revoke`).set(auth(owner.token)).expect(201);
    await request(h.http).get("/api/v1/auth/screen-lock").set(auth(phone)).expect(401);
    await request(h.http).get("/api/v1/auth/screen-lock").set(auth(owner.token)).expect(200);
  });

  it("needs a sign-in, and one of the known ways to open", async () => {
    await request(h.http).post("/api/v1/auth/screen-lock/lock").expect(401);
    await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(owner.token)).send({ way: "bad" }).expect(400);
  });
});
