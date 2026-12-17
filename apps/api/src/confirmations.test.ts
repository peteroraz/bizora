import request from "supertest";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfirmationsService, maskIp, snapshotHash } from "./modules/confirmations/confirmations.service.js";
import type { SpaceContext } from "./modules/spaces/space-context.js";
import { SpaceDb } from "./modules/spaces/space-db.js";
import { SpacesService } from "./modules/spaces/spaces.service.js";
import { spacePermissionsFor } from "@bizora/contracts";
import { auth, boot, password, type Harness } from "./test-support.js";

/** ADR-111: confirmation links. The recipient answers once, by link, and the device is recorded openly. */
describe("confirmation links (ADR-111)", () => {
  let h: Harness;
  let service: ConfirmationsService;
  const people: Record<string, { id: string; token: string }> = {};
  let book: string;
  let otherBook: string;
  let space: SpaceContext;
  const entry = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

  const peek = (token: string, cookie?: string) => {
    const call = request(h.http).post("/api/v1/public/confirmations/peek").send({ token });
    return cookie ? call.set("Cookie", cookie) : call;
  };
  const answer = (body: object, headers: Record<string, string> = {}) => request(h.http).post("/api/v1/public/confirmations/answer").set(headers).send(body);
  const make = (overrides: Partial<Parameters<ConfirmationsService["create"]>[1]> = {}) =>
    service.create(space, { entityType: "book_entry", entityId: entry, recipientLabel: "Emeka Hardware", amountMinor: 2500000n, occurredOn: "2026-12-16", reference: "100004261216140512345678904321", bank: "GTBank", ...overrides });

  beforeAll(async () => {
    h = await boot();
    service = h.app.get(ConfirmationsService);
    for (const name of ["ada", "emeka", "chidi"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@confirm.test`, password, displayName: name === "ada" ? "Ada Okafor" : name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    const spaces = h.app.get(SpacesService);
    book = (await spaces.create({ userId: people.ada!.id, correlationId: "test" }, { kind: "book", name: "Ada household", currency: "NGN", timeZone: "Africa/Lagos" })).id;
    otherBook = (await spaces.create({ userId: people.chidi!.id, correlationId: "test" }, { kind: "book", name: "Chidi book", currency: "NGN", timeZone: "Africa/Lagos" })).id;
    space = {
      userId: people.ada!.id,
      spaceId: book,
      kind: "book",
      name: "Ada household",
      status: "active",
      currency: "NGN",
      timeZone: "Africa/Lagos",
      memberId: "",
      role: "owner",
      permissions: spacePermissionsFor("book", "owner"),
      correlationId: "test",
      ip: null,
      userAgent: null,
    };
  });

  afterAll(async () => {
    await h.close();
  });

  it("makes a link that holds only a random token, shows the recipient no account numbers, and keeps a hash of what they see", async () => {
    const link = await make();
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = (await h.client.query<{ token_hash: string; snapshot: Record<string, string> }>("SELECT token_hash, snapshot FROM confirmation_requests WHERE id = $1", [link.id])).rows[0]!;
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(link.token);
    expect(stored.snapshot).toEqual({ senderName: "Ada Okafor", recipientLabel: "Emeka Hardware", amountMinor: "2500000", currency: "NGN", occurredOn: "2026-12-16", referenceLast4: "4321", bank: "GTBank" });
    expect(snapshotHash(link.snapshot)).toMatch(/^[0-9a-f]{64}$/);

    const seen = await peek(link.token).expect(201);
    expect(seen.body.data).toMatchObject({ state: "pending", snapshot: { amountMinor: "2500000", referenceLast4: "4321" }, answer: null });
    expect(seen.headers["cache-control"]).toBe("no-store");
    expect(seen.headers["set-cookie"]?.[0]).toMatch(/^bukzora_seen=.*Path=\/api\/v1\/public\/confirmations.*HttpOnly/);
    expect(JSON.stringify(seen.body)).not.toMatch(/space|entity|ada@/i);
    await peek("x".repeat(43)).expect(404);
  });

  it("takes one answer, records the device openly, and refuses a second", async () => {
    const link = await make();
    const { nonce } = (await peek(link.token).expect(201)).body.data;
    // Received needs the typed name and the tick.
    await answer({ token: link.token, nonce, answer: "received" }).expect(400);
    await answer({ token: link.token, nonce: "x".repeat(43), answer: "received", typedName: "Emeka Obi", ticked: true }).expect(403);
    const done = await answer(
      {
        token: link.token,
        nonce,
        answer: "received",
        typedName: "Emeka Obi",
        ticked: true,
        device: { screen: "412x915", timeZone: "Africa/Lagos", language: "en-NG" },
        location: { lat: 6.4541, lng: 3.3947, accuracyM: 35.4 },
      },
      { "user-agent": "Mozilla/5.0 (Linux; Android 13; TECNO KI5q)", "sec-ch-ua-platform": '"Android"', cookie: "bukzora_seen=abcdefghijklmnop1234" },
    ).expect(201);
    expect(done.body.data.answer).toBe("received");
    expect((await answer({ token: link.token, nonce, answer: "not_received" }).expect(410)).body.error.code).toBe("LINK_ANSWERED");
    expect((await peek(link.token).expect(201)).body.data).toMatchObject({ state: "answered", answer: { answer: "received" } });

    const detail = (await request(h.http).get(`/api/v1/spaces/${book}/confirmations/${link.id}`).set(auth(people.ada!.token)).expect(200)).body.data.confirmation;
    expect(detail.answer).toMatchObject({ answer: "received", typedName: "Emeka Obi", evidenceLevel: "link", matchesSnapshot: true });
    expect(detail.device).toMatchObject({
      userAgent: "Mozilla/5.0 (Linux; Android 13; TECNO KI5q)",
      clientHints: { "sec-ch-ua-platform": '"Android"' },
      timeZone: "Africa/Lagos",
      screen: "412x915",
      language: "en-NG",
      seenBefore: true,
      location: { lat: "6.454100", lng: "3.394700", accuracyM: 35 },
    });
    // Answers are the recipient's word: the database refuses to change them.
    await expect(h.client.query("UPDATE confirmation_answers SET answer = 'not_received'")).rejects.toThrow(/cannot be changed/);
  });

  it("records a different amount, and a signed-in answer as stronger evidence", async () => {
    const link = await make();
    const { nonce } = (await peek(link.token)).body.data;
    await answer({ token: link.token, nonce, answer: "different_amount", typedName: "Emeka Obi", ticked: true }).expect(400);
    await answer({ token: link.token, nonce, answer: "different_amount", amount: "20,000", typedName: "Emeka Obi", ticked: true }, auth(people.emeka!.token)).expect(201);
    const detail = (await request(h.http).get(`/api/v1/spaces/${book}/confirmations/${link.id}`).set(auth(people.ada!.token)).expect(200)).body.data.confirmation;
    expect(detail.answer).toMatchObject({ answer: "different_amount", amountMinor: "2000000", evidenceLevel: "signed_in" });
    const signedIn = (await h.client.query("SELECT signed_in_user_id FROM confirmation_answers WHERE request_id = $1", [link.id])).rows[0];
    expect(signedIn).toEqual({ signed_in_user_id: people.emeka!.id });
  });

  it("refuses cancelled, expired and reported links", async () => {
    const cancelled = await make();
    await request(h.http).post(`/api/v1/spaces/${book}/confirmations/${cancelled.id}/revoke`).set(auth(people.ada!.token)).expect(201);
    const nonce = (await peek(cancelled.token)).body.data.nonce;
    expect((await peek(cancelled.token)).body.data.state).toBe("revoked");
    expect((await answer({ token: cancelled.token, nonce, answer: "not_received" }).expect(410)).body.error.code).toBe("LINK_REVOKED");

    const old = await make();
    await h.client.query("UPDATE confirmation_requests SET expires_at = now() - interval '1 minute' WHERE id = $1", [old.id]);
    expect((await answer({ token: old.token, nonce: (await peek(old.token)).body.data.nonce, answer: "other", note: "Late" }).expect(410)).body.error.code).toBe("LINK_EXPIRED");

    const odd = await make();
    await request(h.http).post("/api/v1/public/confirmations/report").send({ token: odd.token, reason: "I don't know this person" }).expect(201);
    expect((await peek(odd.token)).body.data.state).toBe("frozen");
    const reports = (await h.client.query("SELECT link_kind, reason FROM link_reports")).rows;
    expect(reports).toEqual([{ link_kind: "confirmation", reason: "I don't know this person" }]);

    await expect(make({ expiresInDays: 31 })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(make({ amountMinor: 0n })).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("counts links against the person's links a month", async () => {
    await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{confirmation_links_per_month}', '6') WHERE code = 'books_free'`);
    await expect(make()).rejects.toMatchObject({ code: "PLAN_LIMIT" });
  });

  it("shows a book's links only to its people, and keeps them out of other books in the database", async () => {
    const list = await request(h.http).get(`/api/v1/spaces/${book}/confirmations?entityType=book_entry&entityId=${entry}`).set(auth(people.ada!.token)).expect(200);
    expect(list.body.data.items.length).toBeGreaterThanOrEqual(6);
    await request(h.http).get(`/api/v1/spaces/${book}/confirmations?entityType=book_entry&entityId=${entry}`).set(auth(people.chidi!.token)).expect(404);
    const first = list.body.data.items[0].id as string;
    await request(h.http).get(`/api/v1/spaces/${otherBook}/confirmations/${first}`).set(auth(people.chidi!.token)).expect(404);
    const seen = await h.app.get(SpaceDb).run(otherBook, (tx) => tx.execute(sql`SELECT count(*)::int AS n FROM confirmation_requests`));
    expect(((Array.isArray(seen) ? seen : (seen as { rows: unknown[] }).rows) as { n: number }[])[0]!.n).toBe(0);
  });

  it("hides the last part of an address", () => {
    expect(maskIp("102.89.34.201")).toBe("102.89.34.x");
    expect(maskIp("::ffff:102.89.34.201")).toBe("102.89.34.x");
    expect(maskIp("2c0f:f5c0:abcd:1234::1")).toBe("2c0f:f5c0:abcd::x");
    expect(maskIp(null)).toBeNull();
  });
});
