import { randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readingVerdict } from "./modules/admin/reading-accuracy.js";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, boot, password, testEnv, type Harness } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";
const sure = (value: string | null) => ({ value, confidence: "sure" });
const check = (value: string | null) => ({ value, confidence: "check" });
const missing = { value: null, confidence: "missing" };

describe("how right an AI reading was (ADR-124)", () => {
  const receipt = {
    amount: sure("2500000"),
    currency: sure("NGN"),
    date: sure("2026-12-16"),
    time: sure("14:05"),
    direction: sure("out"),
    status: sure("successful"),
    senderName: sure("ADA OKAFOR"),
    senderBank: sure("GTBank"),
    senderAccount: sure("••••6789"),
    recipientName: check("EMEKA HARDWARE VENTURES"),
    recipientBank: missing,
    recipientAccount: sure("••••4321"),
    reference: sure("100004"),
    narration: missing,
  };

  it("counts a sure field the person changed as wrong, and a 'Please check' field kept as read as right", () => {
    // Saved in Lagos on the 16th, as read; the person is who the money went to.
    const kept = { kind: "out", amountMinor: "2500000", occurredAt: "2026-12-16T13:05:00.000Z", personName: "Emeka Hardware Ventures", categoryId: null, note: null, reference: "100004" };
    expect(readingVerdict("transfer_receipt", receipt, kept, "Africa/Lagos")).toEqual({ fields: 5, wrong: 0, checked: 1, checkedRight: 1 });
    const changed = { ...kept, amountMinor: "2400000", personName: "Emeka" };
    expect(readingVerdict("transfer_receipt", receipt, changed, "Africa/Lagos")).toEqual({ fields: 5, wrong: 1, checked: 1, checkedRight: 0 });
    // The day is the book's own: 23:30 UTC on the 15th is already the 16th in Lagos; 22:30 UTC is still the 15th.
    expect(readingVerdict("transfer_receipt", receipt, { ...kept, occurredAt: "2026-12-15T23:30:00.000Z" }, "Africa/Lagos").wrong).toBe(0);
    expect(readingVerdict("transfer_receipt", receipt, { ...kept, occurredAt: "2026-12-15T22:30:00.000Z" }, "Africa/Lagos").wrong).toBe(1);
  });

  it("takes the sender as the person when money came in, and reads spoken records field by field", () => {
    const incoming = { ...receipt, direction: sure("in"), senderName: sure("BOLA ADE") };
    expect(readingVerdict("transfer_receipt", incoming, { kind: "in", amountMinor: "2500000", occurredAt: "2026-12-16T09:00:00Z", personName: "Bola Ade", reference: "100004", note: null }, "Africa/Lagos").wrong).toBe(0);
    const spoken = { kind: sure("lend"), amount: sure("500000"), date: sure("2026-12-16"), personName: check("Chidi"), category: missing, note: sure("school fees") };
    expect(readingVerdict("money_record_voice", spoken, { kind: "lend", amountMinor: "500000", occurredAt: "2026-12-16T09:00:00Z", personName: "Chidi", categoryId: null, note: "School fees" }, "Africa/Lagos")).toEqual({
      fields: 5,
      wrong: 0,
      checked: 1,
      checkedRight: 1,
    });
    // Left empty when it was read as sure: wrong. Wrong is worse than empty.
    expect(readingVerdict("money_record_voice", spoken, { kind: "lend", amountMinor: "500000", occurredAt: "2026-12-16T09:00:00Z", personName: "Chidi", note: null }, "Africa/Lagos").wrong).toBe(1);
  });
});

describe("My Books pilot measures in Admin (ADR-124)", () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let staff = "";
  const people: Record<string, { id: string; token: string }> = {};
  const books: Record<string, string> = {};
  const as = (who: string) => auth(people[who]!.token);
  const measures = async (days = 14) => (await request(h.http).get(`/api/admin/v1/pilot/measures/my-books?days=${days}`).set({ cookie: staff, "x-bizora-admin": "1" }).expect(200)).body.data;
  const add = (who: string, body: Record<string, unknown>) =>
    request(h.http)
      .post(`/api/v1/books/${books[who]}/entries`)
      .set(as(who))
      .send({ id: randomUUID(), kind: "out", amountMinor: "100000", occurredAt: new Date().toISOString(), ...body })
      .expect(201);
  /** Moves fixtures back in time. Records and answers can never be changed, so the guards are off for this alone. */
  const backdate = async (statement: string, values: unknown[]) => {
    await h.client.query("SET session_replication_role = replica");
    try {
      await h.client.query(statement, values);
    } finally {
      await h.client.query("SET session_replication_role = origin");
    }
  };
  const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2048)]);

  beforeAll(async () => {
    google = await fakeGoogle();
    h = await boot(
      testEnv({
        GOOGLE_OAUTH_CLIENT_ID: "google-test-client",
        GOOGLE_OAUTH_CLIENT_SECRET: "google-test-secret",
        GOOGLE_OAUTH_ISSUER: google.issuer,
        ADMIN_WEB_ORIGIN: ADMIN,
        ADMIN_BOOTSTRAP_EMAILS: "boss@bizora.test",
      }),
    );
    staff = await google.signIn(h.http, "boss@bizora.test", "g-boss");
    for (const [name, display] of [
      ["ada", "Ada Okafor"],
      ["bola", "Bola Ade"],
      ["chidi", "Chidi Eze"],
    ] as const) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@measures.test`, password, displayName: display, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    for (const name of ["ada", "chidi"]) {
      books[name] = (await request(h.http).post("/api/v1/books").set(as(name)).send({ name: `${name} home`, type: "household_budget", currency: "NGN" }).expect(201)).body.data.book.id as string;
    }
  }, 90_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  it("counts records, reads, links and AI cost per person, and who to call", async () => {
    // Ada: a receipt read and saved (the "Please check" name changed), a typed record, and a correction.
    const receipt = (await request(h.http).post(`/api/v1/spaces/${books.ada}/evidence`).set(as("ada")).set("content-type", "application/octet-stream").send(jpeg()).expect(201)).body.data.evidence.id;
    const reading = (await request(h.http).post(`/api/v1/spaces/${books.ada}/evidence/${receipt}/read`).set(as("ada")).expect(201)).body.data.reading;
    const fields = reading.fields as Record<string, { value: string | null }>;
    const read = await add("ada", {
      amountMinor: fields.amount!.value,
      evidenceIds: [receipt],
      readingId: reading.id,
      personName: "Emeka Hardware",
      reference: fields.reference!.value,
      note: fields.narration!.value,
    });
    const typed = (await add("ada", { kind: "in", amountMinor: "900000" })).body.data.entry;
    await request(h.http)
      .post(`/api/v1/books/${books.ada}/entries/${typed.id}/correct`)
      .set(as("ada"))
      .send({ id: randomUUID(), replacement: { id: randomUUID(), kind: "in", amountMinor: "950000", occurredAt: typed.occurredAt } })
      .expect(200);
    // A confirmation link made 4 days ago and answered the next day; another made today, not answered yet.
    const link = (await request(h.http).post(`/api/v1/books/${books.ada}/entries/${read.body.data.entry.id}/confirmations`).set(as("ada")).send({ recipientLabel: "Emeka Hardware" }).expect(201)).body.data;
    const seen = (await request(h.http).post("/api/v1/public/confirmations/peek").send({ token: link.token }).expect(201)).body.data;
    await request(h.http).post("/api/v1/public/confirmations/answer").send({ token: link.token, nonce: seen.nonce, answer: "received", typedName: "Emeka", ticked: true, device: {} }).expect(201);
    await backdate("UPDATE confirmation_requests SET created_at = now() - interval '4 days' WHERE id = $1", [link.confirmation.id]);
    await backdate("UPDATE confirmation_answers SET answered_at = now() - interval '3 days' WHERE request_id = $1", [link.confirmation.id]);
    const other = (await add("ada", {})).body.data.entry;
    await request(h.http).post(`/api/v1/books/${books.ada}/entries/${other.id}/confirmations`).set(as("ada")).send({ recipientLabel: "Mama Nkechi" }).expect(201);

    // Chidi: a book, one record ten days ago and nothing since. Bola: switched on three days ago, no book.
    await add("chidi", {});
    await backdate("UPDATE book_entries SET created_at = now() - interval '10 days' WHERE created_by_user_id = $1", [people.chidi!.id]);
    await h.client.query("UPDATE user_features SET updated_at = now() - interval '3 days' WHERE user_id = $1", [people.bola!.id]);

    const data = await measures();
    expect(data.totals).toMatchObject({
      people: 3,
      withBook: 2,
      activeInPeriod: 2,
      records: { added: 4, corrected: 1, removed: 0 },
      receipts: { reads: 1, saved: 1, noneWrong: 1, checked: 1, checkedRight: 0, wrong: 0 },
      voice: { reads: 0, saved: 0 },
      links: { made: 2, answered: 1, due: 1, answeredIn3Days: 1 },
    });
    expect(data.totals.receipts.fields).toBeGreaterThanOrEqual(3);
    const ada = data.people.find((person: { id: string }) => person.id === people.ada!.id);
    expect(ada).toMatchObject({ name: "Ada Okafor", email: "ada@measures.test", switchedOn: true, books: 1, records: 3, weeksActive: 1, receiptReads: 1, linksMade: 2, linksAnswered: 1 });
    expect(BigInt(ada.aiMicros)).toBeGreaterThan(0n);
    // Active this month: Ada, and Chidi if ten days ago was still this month (in Lagos). Only Ada's reads cost anything.
    const lagosMonth = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit" }).format(at);
    const active = lagosMonth(new Date(Date.now() - 10 * 86_400_000)) === lagosMonth(new Date()) ? 2 : 1;
    expect(data.totals.ai).toEqual({ usedMicros: ada.aiMicros, activePeople: active, perActivePersonMicros: (BigInt(ada.aiMicros) / BigInt(active)).toString() });
    expect(data.calls).toEqual([
      { id: people.chidi!.id, name: "Chidi Eze", reason: "quiet", days: 10, lastRecordAt: expect.any(String) },
      { id: people.bola!.id, name: "Bola Ade", reason: "noBook", days: 3, lastRecordAt: null },
    ]);
    // Nothing anyone typed: no amounts, notes, names of the people in their books, or book names.
    const text = JSON.stringify(data);
    for (const typedText of ["Emeka", "Mama Nkechi", "ada home", "950000", "900000"]) expect(text).not.toContain(typedText);

    // Seven days back, Chidi's record is out of the period.
    expect((await measures(7)).totals.activeInPeriod).toBe(1);
  });

  it("counts people who added records in 3 of the last 4 weeks, out of those with a book for 4 weeks or more", async () => {
    await h.client.query("UPDATE spaces SET created_at = now() - interval '40 days' WHERE id = ANY($1::uuid[])", [[books.ada, books.chidi]]);
    expect((await measures()).totals.steady).toEqual({ people: 0, of: 2 });
    // Ada's records spread over this week and the two before it.
    await backdate(
      `UPDATE book_entries SET created_at = now() - (interval '8 days' * (row_number - 1)) FROM (
         SELECT id, row_number() OVER (ORDER BY created_at) FROM book_entries WHERE created_by_user_id = $1 AND reverses_entry_id IS NULL AND replaces_entry_id IS NULL
       ) ranked WHERE book_entries.id = ranked.id`,
      [people.ada!.id],
    );
    expect((await measures(30)).people.find((person: { id: string }) => person.id === people.ada!.id).weeksActive).toBe(3);
    expect((await measures()).totals.steady).toEqual({ people: 1, of: 2 });
  });

  it("is for Bukzora staff only", async () => {
    await request(h.http).get("/api/admin/v1/pilot/measures/my-books").set(as("ada")).expect(401);
    await request(h.http).get("/api/admin/v1/pilot/measures/my-books").expect(401);
  });
});
