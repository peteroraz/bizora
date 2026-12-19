import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

/** ADR-117: Request confirmation on a Money Out record in My Books. */
describe("Request confirmation in My Books (ADR-117)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  let home = "";

  const as = (who: string) => auth(people[who]!.token);
  const add = (body: object) =>
    request(h.http)
      .post(`/api/v1/books/${home}/entries`)
      .set(as("ada"))
      .send({ id: randomUUID(), occurredAt: new Date(Date.UTC(2026, 11, 16, 13, 5)).toISOString(), kind: "out", amountMinor: "2500000", personName: "Emeka Hardware", reference: "100004261216140512345678904321", ...body });
  const ask = (entryId: string, body: object = {}, who = "ada") => request(h.http).post(`/api/v1/books/${home}/entries/${entryId}/confirmations`).set(as(who)).send({ recipientLabel: "Emeka Hardware", ...body });
  const peek = (token: string) => request(h.http).post("/api/v1/public/confirmations/peek").send({ token });
  const linksOn = async (entryId: string) => (await request(h.http).get(`/api/v1/spaces/${home}/confirmations?entityType=book_entry&entityId=${entryId}`).set(as("ada")).expect(200)).body.data.items;

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@links.test`, password, displayName: name === "ada" ? "Ada Okafor" : "Bola", intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    home = (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name: "Building", type: "building_project", currency: "NGN" }).expect(201)).body.data.book.id;
    const invite = await request(h.http).post(`/api/v1/spaces/${home}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.body.data.invite.token }).expect(201);
  });

  afterAll(async () => {
    await h.close();
  });

  it("makes a link for a Money Out record that shows only what the recipient needs, and puts the answer on the record", async () => {
    const entry = (await add({}).expect(201)).body.data.entry;
    const made = (await ask(entry.id, { expiresInDays: 3 }).expect(201)).body.data;
    expect(made.confirmation.snapshot).toEqual({ senderName: "Ada Okafor", recipientLabel: "Emeka Hardware", amountMinor: "2500000", currency: "NGN", occurredOn: "2026-12-16", referenceLast4: "4321", bank: null });
    const seen = (await peek(made.token).expect(201)).body.data;
    expect(seen).toMatchObject({ state: "pending", hasReceipt: false });
    expect(JSON.stringify(seen)).not.toContain("100004261216");

    // The book lists it as waiting; then the recipient answers, and the sender sees it on the record and is told.
    expect((await request(h.http).get(`/api/v1/books/${home}/confirmations?waiting=1`).set(as("ada")).expect(200)).body.data.items.map((item: { id: string }) => item.id)).toEqual([made.confirmation.id]);
    await request(h.http).post("/api/v1/public/confirmations/answer").send({ token: made.token, nonce: seen.nonce, answer: "received", typedName: "Emeka Obi", ticked: true, device: {} }).expect(201);
    const [link] = await linksOn(entry.id);
    expect(link).toMatchObject({ state: "answered", answer: { answer: "received", typedName: "Emeka Obi", evidenceLevel: "link", matchesSnapshot: true } });
    expect((await request(h.http).get(`/api/v1/books/${home}/confirmations?waiting=1`).set(as("ada")).expect(200)).body.data.items).toEqual([]);
    const told = (await request(h.http).get("/api/v1/me/notifications").set(as("ada")).expect(200)).body.data.items;
    expect(told[0]).toMatchObject({ kind: "confirmation.answered", actorName: "Emeka Obi" });
  });

  it("asks only on Money Out records that stand, by people who may send links, in an open book", async () => {
    const received = (await add({ kind: "in" }).expect(201)).body.data.entry;
    await ask(received.id).expect(400);
    const sent = (await add({}).expect(201)).body.data.entry;
    await ask(sent.id, {}, "bola").expect(403);
    await ask(sent.id, { recipientLabel: "E" }).expect(400);
    await ask(sent.id, { expiresInDays: 31 }).expect(400);
    await ask(sent.id, { showReceipt: true }).expect(400);
    await request(h.http).post(`/api/v1/books/${home}/entries/${sent.id}/correct`).set(as("ada")).send({ id: randomUUID() }).expect(200);
    await ask(sent.id).expect(400);
  });

  it("keeps one live link per record: a new link, or correcting the record, cancels the one still waiting", async () => {
    const entry = (await add({}).expect(201)).body.data.entry;
    const first = (await ask(entry.id).expect(201)).body.data;
    const second = (await ask(entry.id).expect(201)).body.data;
    expect((await peek(first.token).expect(201)).body.data.state).toBe("revoked");
    expect((await peek(second.token).expect(201)).body.data.state).toBe("pending");
    await request(h.http)
      .post(`/api/v1/books/${home}/entries/${entry.id}/correct`)
      .set(as("ada"))
      .send({ id: randomUUID(), replacement: { id: randomUUID(), kind: "out", amountMinor: "2400000", occurredAt: entry.occurredAt } })
      .expect(200);
    expect((await peek(second.token).expect(201)).body.data.state).toBe("revoked");
  });

  it("shows the record's receipt on the link only when the sender ticks it, and only while the link is open", async () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(1024)]);
    const receipt = (await request(h.http).post(`/api/v1/spaces/${home}/evidence`).set(as("ada")).set("content-type", "application/octet-stream").send(bytes).expect(201)).body.data.evidence.id;
    const entry = (await add({ evidenceIds: [receipt] }).expect(201)).body.data.entry;
    const hidden = (await ask(entry.id).expect(201)).body.data;
    expect((await peek(hidden.token).expect(201)).body.data.hasReceipt).toBe(false);
    await request(h.http).post("/api/v1/public/confirmations/receipt").send({ token: hidden.token }).expect(404);

    const shown = (await ask(entry.id, { showReceipt: true }).expect(201)).body.data;
    expect(shown.confirmation.showsReceipt).toBe(true);
    expect((await peek(shown.token).expect(201)).body.data.hasReceipt).toBe(true);
    const file = await request(h.http).post("/api/v1/public/confirmations/receipt").send({ token: shown.token }).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    });
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("image/jpeg");
    expect(file.headers["cache-control"]).toBe("no-store");
    expect(Buffer.compare(file.body as Buffer, bytes)).toBe(0);

    await request(h.http).post(`/api/v1/spaces/${home}/confirmations/${shown.confirmation.id}/revoke`).set(as("ada")).expect(201);
    await request(h.http).post("/api/v1/public/confirmations/receipt").send({ token: shown.token }).expect(404);
  });

  it("counts links towards the month's limit", async () => {
    await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{confirmation_links_per_month}', '0') WHERE code = 'books_free'`);
    try {
      const entry = (await add({}).expect(201)).body.data.entry;
      expect((await ask(entry.id).expect(402)).body.error.code).toBe("PLAN_LIMIT");
    } finally {
      await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{confirmation_links_per_month}', '30') WHERE code = 'books_free'`);
    }
  });
});
