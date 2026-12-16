import request from "supertest";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SpaceDb } from "./modules/spaces/space-db.js";
import { SpacesService } from "./modules/spaces/spaces.service.js";
import { auth, boot, password, shop, type Harness, type Shop } from "./test-support.js";

/** ADR-107: spaces, the space guard, invite links, and row-level security on space tables. */
describe("spaces (ADR-107)", () => {
  let h: Harness;
  let service: SpacesService;
  let spaceDb: SpaceDb;
  let owner: Shop;
  const tokens: Record<string, string> = {};
  const userIds: Record<string, string> = {};
  let book: string;
  let otherBook: string;

  const account = async (name: string) => {
    const email = `${name}@spaces.test`;
    const response = await request(h.http).post("/api/v1/auth/register").send({ email, password, displayName: name, intent: "my_books" }).expect(201);
    tokens[name] = response.body.data.accessToken as string;
    userIds[name] = response.body.data.user.id as string;
  };
  const actor = (name: string) => ({ userId: userIds[name]!, correlationId: "test" });
  const members = (name: string, space = book) => request(h.http).get(`/api/v1/spaces/${space}/members`).set(auth(tokens[name]!));
  const invite = (name: string, body: object, space = book) => request(h.http).post(`/api/v1/spaces/${space}/invites`).set(auth(tokens[name]!)).send(body);
  const accept = (name: string, token: string) => request(h.http).post("/api/v1/space-invites/accept").set(auth(tokens[name]!)).send({ token });

  beforeAll(async () => {
    h = await boot();
    service = h.app.get(SpacesService);
    spaceDb = h.app.get(SpaceDb);
    owner = await shop(h.http, "shopowner@spaces.test", "Spaces Stores");
    for (const name of ["ada", "bola", "chidi", "dayo"]) await account(name);
    book = (await service.create(actor("ada"), { kind: "book", name: "Ada household", currency: "NGN", timeZone: "Africa/Lagos" })).id;
    otherBook = (await service.create(actor("dayo"), { kind: "book", name: "Dayo private book", currency: "NGN", timeZone: "Africa/Lagos" })).id;
  });

  afterAll(async () => {
    await h.close();
  });

  it("lists only the person's own spaces, and lets a business owner have them too", async () => {
    const mine = await request(h.http).get("/api/v1/spaces").set(auth(tokens.ada!)).expect(200);
    expect(mine.body.data.items).toEqual([expect.objectContaining({ id: book, kind: "book", name: "Ada household", role: "owner" })]);
    expect(JSON.stringify(mine.body)).not.toContain("Dayo private book");
    // A person signed in to their business (an access session) can use spaces as well.
    const shopBook = await service.create({ userId: owner.userId, correlationId: "test" }, { kind: "group", name: "Market ajo", currency: "NGN", timeZone: "Africa/Lagos" });
    const theirs = await request(h.http).get("/api/v1/spaces").set(auth(owner.token)).expect(200);
    expect(theirs.body.data.items).toEqual([expect.objectContaining({ id: shopBook.id, kind: "group", role: "owner" })]);
    await request(h.http).get(`/api/v1/spaces/${shopBook.id}/members`).set(auth(owner.token)).expect(200);
    await request(h.http).get("/api/v1/spaces").expect(401);
  });

  it("answers not found alike for a space you are not in and one that does not exist", async () => {
    const notMine = await members("ada", otherBook).expect(404);
    const missing = await members("ada", "00000000-0000-4000-8000-000000000000").expect(404);
    expect(notMine.body.error.code).toBe("SPACE_NOT_FOUND");
    expect(missing.body.error.message).toBe(notMine.body.error.message);
    await members("ada", "not-a-uuid").expect(404);
    expect(JSON.stringify(notMine.body)).not.toContain("Dayo");
  });

  it("invites by link: shown once, hashed, for one use, and only the right email when named", async () => {
    const made = await invite("ada", { role: "editor" }).expect(201);
    const token = made.body.data.invite.token as string;
    const stored = (await h.client.query<{ token_hash: string }>("SELECT token_hash FROM space_invites WHERE id = $1", [made.body.data.invite.id])).rows[0]!;
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.token_hash).not.toContain(token);
    const peek = await request(h.http).post("/api/v1/space-invites/peek").send({ token }).expect(201);
    expect(peek.body.data).toMatchObject({ kind: "book", name: "Ada household", role: "editor", invitedBy: "ada" });
    await accept("bola", token).expect(201);
    expect((await accept("chidi", token).expect(410)).body.error.code).toBe("LINK_ANSWERED");
    const list = await members("bola").expect(200);
    expect(list.body.data.members.map((member: { displayName: string; role: string }) => `${member.displayName}:${member.role}`)).toEqual(["ada:owner", "bola:editor"]);
    // An editor can read the list but sees no invites and cannot invite.
    expect(list.body.data.invites).toEqual([]);
    expect((await invite("bola", { role: "viewer" }).expect(403)).body.error.code).toBe("SPACE_FORBIDDEN");

    const forDayo = (await invite("ada", { role: "viewer", email: "dayo@spaces.test" }).expect(201)).body.data.invite.token as string;
    expect((await accept("chidi", forDayo).expect(403)).body.error.code).toBe("INVITE_EMAIL_MISMATCH");
    await accept("dayo", forDayo).expect(201);
    await invite("ada", { role: "owner" }).expect(400);
    await invite("ada", { role: "treasurer" }).expect(400);
  });

  it("refuses cancelled and expired links", async () => {
    const made = (await invite("ada", { role: "viewer" }).expect(201)).body.data.invite;
    await request(h.http).post(`/api/v1/spaces/${book}/invites/${made.id}/revoke`).set(auth(tokens.ada!)).expect(201);
    expect((await accept("chidi", made.token).expect(410)).body.error.code).toBe("LINK_REVOKED");
    const old = (await invite("ada", { role: "viewer" }).expect(201)).body.data.invite;
    await h.client.query("UPDATE space_invites SET expires_at = now() - interval '1 minute' WHERE id = $1", [old.id]);
    expect((await accept("chidi", old.token).expect(410)).body.error.code).toBe("LINK_EXPIRED");
    await request(h.http).post("/api/v1/space-invites/peek").send({ token: "x".repeat(43) }).expect(404);
  });

  it("changes roles, keeps an owner, and cuts a removed member off on their next request", async () => {
    const list = (await members("ada").expect(200)).body.data.members as { id: string; displayName: string }[];
    const bola = list.find((member) => member.displayName === "bola")!.id;
    const ada = list.find((member) => member.displayName === "ada")!.id;
    expect((await request(h.http).post(`/api/v1/spaces/${book}/members/${ada}/remove`).set(auth(tokens.ada!)).expect(409)).body.error.code).toBe("LAST_OWNER");
    await request(h.http).patch(`/api/v1/spaces/${book}/members/${ada}`).set(auth(tokens.ada!)).send({ role: "viewer" }).expect(409);
    await request(h.http).patch(`/api/v1/spaces/${book}/members/${bola}`).set(auth(tokens.ada!)).send({ role: "auditor" }).expect(200);
    await members("bola").expect(200);
    await request(h.http).post(`/api/v1/spaces/${book}/members/${bola}/remove`).set(auth(tokens.ada!)).expect(201);
    await members("bola").expect(404);
    expect((await request(h.http).get("/api/v1/spaces").set(auth(tokens.bola!)).expect(200)).body.data.items).toEqual([]);
    const audit = (await h.client.query("SELECT action FROM audit_events WHERE space_id = $1 ORDER BY created_at", [book])).rows.map((row: { action: string }) => row.action);
    expect(audit).toEqual(expect.arrayContaining(["space.created", "space.invite.accepted", "space.member.role_changed", "space.member.removed"]));
  });

  it("refuses shop phones signed in with a PIN", async () => {
    await h.client.query(`UPDATE plans SET limits = jsonb_set(jsonb_set(limits, '{max_staff}', '30'), '{max_devices}', '5')`);
    const staff = await request(h.http).post("/api/v1/staff").set(auth(owner.token)).send({ displayName: "Emeka", role: "SALES", branchId: owner.branchId, pin: "7395" }).expect(201);
    const device = await request(h.http).post("/api/v1/shop-devices").set(auth(owner.token)).send({ name: "Counter phone", branchId: owner.branchId }).expect(201);
    const cookie = (device.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_device="))!.split(";")[0] as string;
    const pin = await request(h.http).post("/api/v1/shop/pin-login").set("Cookie", cookie).send({ staffId: staff.body.data.staff.id, pin: "7395" }).expect(201);
    const session = (pin.headers["set-cookie"] as unknown as string[]).find((value) => value.startsWith("bizora_session="))!.split(";")[0] as string;
    await request(h.http).get("/api/v1/auth/me").set("Cookie", `${cookie}; ${session}`).expect(200);
    await request(h.http).get("/api/v1/spaces").set("Cookie", `${cookie}; ${session}`).expect(403);
    await request(h.http).get(`/api/v1/spaces/${book}/members`).set("Cookie", `${cookie}; ${session}`).expect(403);
  });

  describe("row-level security on space tables", () => {
    /** The database's own message (drizzle wraps it in "Failed query"). */
    const refusal = async (work: Promise<unknown>) => {
      try {
        await work;
        return "allowed";
      } catch (error) {
        const failure = error as { message: string; cause?: { message?: string } };
        return failure.cause?.message ?? failure.message;
      }
    };

    it("works as a role that cannot bypass it", async () => {
      const role = (await h.client.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'bukzora_spaces'")).rows;
      expect(role).toEqual([{ rolsuper: false, rolbypassrls: false }]);
    });

    it("shows only the named space's rows, even with no filter in the query", async () => {
      const seen = await spaceDb.run(book, async (tx) => (await tx.execute(sql`SELECT DISTINCT space_id FROM space_members`)) as unknown);
      const rows = (Array.isArray(seen) ? seen : (seen as { rows: unknown[] }).rows) as { space_id: string }[];
      expect(rows.map((row) => row.space_id)).toEqual([book]);
      const spaces = await spaceDb.run(book, async (tx) => (await tx.execute(sql`SELECT name FROM spaces`)) as unknown);
      const names = ((Array.isArray(spaces) ? spaces : (spaces as { rows: unknown[] }).rows) as { name: string }[]).map((row) => row.name);
      expect(names).toEqual(["Ada household"]);
    });

    it("refuses writing into another space, and shows nothing when no space is named", async () => {
      expect(await refusal(spaceDb.run(book, (tx) => tx.execute(sql`INSERT INTO space_members (id, space_id, user_id, role) VALUES (gen_random_uuid(), ${otherBook}, ${userIds.chidi}, 'owner')`)))).toMatch(/row-level security/);
      await expect(spaceDb.run(book, (tx) => tx.execute(sql`UPDATE space_members SET role = 'viewer' WHERE space_id = ${otherBook}`))).resolves.toBeDefined();
      const owners = (await h.client.query("SELECT role FROM space_members WHERE space_id = $1", [otherBook])).rows;
      expect(owners).toEqual([{ role: "owner" }]);
      const none = await h.db.transaction(async (tx) => {
        await tx.execute(sql.raw("SET LOCAL ROLE bukzora_spaces"));
        return (await tx.execute(sql`SELECT count(*)::int AS n FROM space_members`)) as unknown;
      });
      expect(((Array.isArray(none) ? none : (none as { rows: unknown[] }).rows) as { n: number }[])[0]!.n).toBe(0);
    });

    it("cannot read business tables at all", async () => {
      expect(await refusal(spaceDb.run(book, (tx) => tx.execute(sql`SELECT count(*) FROM sales`)))).toMatch(/permission denied/);
      expect(await refusal(spaceDb.run(book, (tx) => tx.execute(sql`SELECT password_hash FROM users`)))).toMatch(/permission denied/);
    });
  });
});
