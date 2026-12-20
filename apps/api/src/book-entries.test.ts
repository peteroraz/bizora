import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

/** ADR-114: My Books records. Never changed; corrections, removals and moves add a cancelling record. */
describe("My Books records (ADR-114)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  let home = "";
  let shop = "";
  let dollars = "";
  let food = "";
  let salary = "";

  const as = (who: string) => auth(people[who]!.token);
  const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
  const add = (who: string, book: string, body: object) => request(h.http).post(`/api/v1/books/${book}/entries`).set(as(who)).send({ id: randomUUID(), occurredAt: at(10), ...body });
  const totals = async (book: string) => (await request(h.http).get(`/api/v1/books/${book}`).set(as("ada")).expect(200)).body.data.totals;
  const makeBook = async (name: string, currency = "NGN") => (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name, type: "household_budget", currency }).expect(201)).body.data.book.id as string;

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola", "chidi"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@entries.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    home = await makeBook("Home");
    shop = await makeBook("Side business");
    dollars = await makeBook("Dollar savings", "USD");
    const categories = (await request(h.http).get(`/api/v1/books/${home}`).set(as("ada")).expect(200)).body.data.categories as { id: string; name: string }[];
    food = categories.find((category) => category.name === "Food and market")!.id;
    salary = categories.find((category) => category.name === "Income")!.id;
    for (const [who, role] of [
      ["bola", "contributor"],
      ["chidi", "viewer"],
    ] as const) {
      const invite = await request(h.http).post(`/api/v1/spaces/${home}/invites`).set(as("ada")).send({ role }).expect(201);
      await request(h.http).post("/api/v1/space-invites/accept").set(as(who)).send({ token: invite.body.data.invite.token }).expect(201);
    }
  });

  afterAll(async () => {
    await h.close();
  });

  it("adds money in and out, adds new people by name, and works out the totals", async () => {
    const pay = await add("ada", home, { kind: "in", amountMinor: "50000000", categoryId: salary, personName: "Zenith Office", note: "December salary" }).expect(201);
    expect(pay.body.data).toMatchObject({ replayed: false, entry: { kind: "in", amountMinor: "50000000", currency: "NGN", person: { name: "Zenith Office" }, category: { name: "Income" }, state: "live", createdBy: "ada" } });
    await add("ada", home, { kind: "out", amountMinor: "1250000", categoryId: food, personName: "zenith office" }).expect(201);
    const people = (await request(h.http).get(`/api/v1/books/${home}`).set(as("ada")).expect(200)).body.data.people;
    expect(people.filter((person: { name: string }) => person.name.toLowerCase() === "zenith office")).toHaveLength(1);
    expect(await totals(home)).toEqual({ moneyIn: "50000000", moneyOut: "1250000", difference: "48750000", owedToYou: "0", youOwe: "0" });
  });

  it("saves a record once however often it is sent, and refuses a different record with the same id", async () => {
    const body = { id: randomUUID(), kind: "out", amountMinor: "350000", occurredAt: at(11), categoryId: food, note: "Tomatoes" };
    const first = await request(h.http).post(`/api/v1/books/${home}/entries`).set(as("ada")).send(body).expect(201);
    const again = await request(h.http).post(`/api/v1/books/${home}/entries`).set(as("ada")).send(body).expect(201);
    expect(again.body.data.replayed).toBe(true);
    expect(again.body.data.entry.id).toBe(first.body.data.entry.id);
    await request(h.http).post(`/api/v1/books/${home}/entries`).set(as("ada")).send({ ...body, amountMinor: "360000" }).expect(409);
    // The same id in another book is refused by the database, though it can't be seen from there.
    await request(h.http).post(`/api/v1/books/${shop}/entries`).set(as("ada")).send({ ...body, categoryId: undefined }).expect(409);
    expect((await totals(home)).moneyOut).toBe("1600000");
  });

  it("checks categories, dates, amounts and archived books", async () => {
    expect((await add("ada", home, { kind: "in", amountMinor: "100", categoryId: food }).expect(400)).body.error.message).toBe("That category is for money going out.");
    await add("ada", home, { kind: "out", amountMinor: "100", occurredAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(400);
    await add("ada", home, { kind: "out", amountMinor: "0" }).expect(400);
    await add("ada", home, { kind: "out", amountMinor: "12.50" }).expect(400);
    await add("ada", home, { kind: "lend", amountMinor: "100" }).expect(400);
    await add("ada", home, { kind: "out", amountMinor: "100", dueOn: "2027-01-01" }).expect(400);
    await add("ada", shop, { kind: "out", amountMinor: "100", categoryId: food }).expect(400);
    const spare = await makeBook("Spare");
    await request(h.http).post(`/api/v1/books/${spare}/archive`).set(as("ada")).expect(200);
    expect((await add("ada", spare, { kind: "out", amountMinor: "100" }).expect(409)).body.error.code).toBe("BOOK_ARCHIVED");
  });

  it("tracks what is owed: lending, paying back part, never more than is owed", async () => {
    const lend = (await add("ada", home, { kind: "lend", amountMinor: "2000000", personName: "Uche", dueOn: "2027-01-31" }).expect(201)).body.data.entry;
    expect(lend).toMatchObject({ outstandingMinor: "2000000", dueOn: "2027-01-31", person: { name: "Uche" } });
    await add("ada", home, { kind: "repay_out", amountMinor: "100", settlesEntryId: lend.id }).expect(400);
    await add("ada", home, { kind: "repay_in", amountMinor: "2000001", settlesEntryId: lend.id }).expect(400);
    const part = (await add("ada", home, { kind: "repay_in", amountMinor: "500000", settlesEntryId: lend.id }).expect(201)).body.data.entry;
    expect(part.person.name).toBe("Uche");
    const borrow = (await add("ada", home, { kind: "borrow", amountMinor: "300000", personName: "Mama Nkechi" }).expect(201)).body.data.entry;
    expect(await totals(home)).toMatchObject({ owedToYou: "1500000", youOwe: "300000" });

    const owed = (await request(h.http).get(`/api/v1/books/${home}/owed`).set(as("ada")).expect(200)).body.data.items;
    expect(owed.map((item: { id: string; outstandingMinor: string }) => [item.id, item.outstandingMinor])).toEqual([
      [lend.id, "1500000"],
      [borrow.id, "300000"],
    ]);
    const story = (await request(h.http).get(`/api/v1/books/${home}/entries/${lend.id}`).set(as("ada")).expect(200)).body.data;
    expect(story.repayments.map((item: { amountMinor: string }) => item.amountMinor)).toEqual(["500000"]);

    // Lending with money paid back on it can't be removed until the paying back is.
    expect((await request(h.http).post(`/api/v1/books/${home}/entries/${lend.id}/correct`).set(as("ada")).send({ id: randomUUID() }).expect(409)).body.error.code).toBe("HAS_REPAYMENTS");
    await request(h.http).post(`/api/v1/books/${home}/entries/${part.id}/correct`).set(as("ada")).send({ id: randomUUID(), reason: "Wrong person" }).expect(200);
    await request(h.http).post(`/api/v1/books/${home}/entries/${lend.id}/correct`).set(as("ada")).send({ id: randomUUID() }).expect(200);
    expect(await totals(home)).toMatchObject({ owedToYou: "0", youOwe: "300000" });
  });

  it("corrects a record by cancelling it and adding the right one; both stay in the history", async () => {
    const wrong = (await add("ada", home, { kind: "out", amountMinor: "750000", categoryId: food, note: "Rice" }).expect(201)).body.data.entry;
    const before = await totals(home);
    const fix = { id: randomUUID(), reason: "It was ₦7,000", replacement: { id: randomUUID(), kind: "out", amountMinor: "700000", occurredAt: wrong.occurredAt, categoryId: food, note: "Rice" } };
    const corrected = await request(h.http).post(`/api/v1/books/${home}/entries/${wrong.id}/correct`).set(as("ada")).send(fix).expect(200);
    expect(corrected.body.data.entry).toMatchObject({ state: "corrected", cancelReason: "It was ₦7,000", replacedById: fix.replacement.id });
    expect(corrected.body.data.replacement).toMatchObject({ amountMinor: "700000", replacesEntryId: wrong.id, wasAmountMinor: "750000", state: "live" });
    expect(BigInt((await totals(home)).moneyOut)).toBe(BigInt(before.moneyOut) - 50000n);

    // Sending the same correction again changes nothing; a second, different one is refused.
    await request(h.http).post(`/api/v1/books/${home}/entries/${wrong.id}/correct`).set(as("ada")).send(fix).expect(200);
    await request(h.http).post(`/api/v1/books/${home}/entries/${wrong.id}/correct`).set(as("ada")).send({ id: randomUUID() }).expect(409);
    expect(BigInt((await totals(home)).moneyOut)).toBe(BigInt(before.moneyOut) - 50000n);

    // The database itself refuses to change or delete a record.
    await expect(h.client.query("UPDATE book_entries SET amount_minor = 1 WHERE id = $1", [wrong.id])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("DELETE FROM book_entries WHERE id = $1", [wrong.id])).rejects.toThrow(/cannot be changed/);

    const list = (await request(h.http).get(`/api/v1/books/${home}/entries?q=rice`).set(as("ada")).expect(200)).body.data.items;
    expect(list.map((item: { amountMinor: string; state: string }) => `${item.amountMinor}:${item.state}`).sort()).toEqual(["700000:live", "750000:corrected"]);
  });

  it("lets someone who can add correct only their own records, on the same day, and never move them", async () => {
    const theirs = (await add("bola", home, { kind: "out", amountMinor: "20000" }).expect(201)).body.data.entry;
    const adas = (await add("ada", home, { kind: "out", amountMinor: "30000" }).expect(201)).body.data.entry;
    expect((await request(h.http).get(`/api/v1/books/${home}/entries/${theirs.id}`).set(as("bola")).expect(200)).body.data).toMatchObject({ canCorrect: true, canMove: false });
    await request(h.http).post(`/api/v1/books/${home}/entries/${adas.id}/correct`).set(as("bola")).send({ id: randomUUID() }).expect(403);
    await request(h.http).post(`/api/v1/books/${home}/entries/${theirs.id}/move`).set(as("bola")).send({ id: randomUUID(), newId: randomUUID(), toBookId: shop }).expect(403);
    await request(h.http).post(`/api/v1/books/${home}/entries/${theirs.id}/correct`).set(as("bola")).send({ id: randomUUID() }).expect(200);
    // Not on a later day.
    const old = randomUUID();
    await h.client.query(
      "INSERT INTO book_entries (id, space_id, kind, amount_minor, currency, occurred_at, request_sha256, created_by_user_id, created_at) VALUES ($1, $2, 'out', 100, 'NGN', now() - interval '3 days', repeat('b', 64), $3, now() - interval '3 days')",
      [old, home, people.bola!.id],
    );
    await request(h.http).post(`/api/v1/books/${home}/entries/${old}/correct`).set(as("bola")).send({ id: randomUUID() }).expect(403);
    await add("chidi", home, { kind: "out", amountMinor: "100" }).expect(403);
    await request(h.http).get(`/api/v1/books/${home}/entries`).set(as("chidi")).expect(200);
  });

  it("moves money in or out to another book in the same money, counted once", async () => {
    const lunch = (await add("ada", home, { kind: "out", amountMinor: "450000", categoryId: food, personName: "Mama Put", note: "Staff lunch" }).expect(201)).body.data.entry;
    const homeBefore = await totals(home);
    const shopBefore = await totals(shop);
    const move = { id: randomUUID(), newId: randomUUID(), toBookId: shop };
    await request(h.http).post(`/api/v1/books/${home}/entries/${lunch.id}/move`).set(as("ada")).send({ ...move, toBookId: dollars }).expect(400);
    await request(h.http).post(`/api/v1/books/${home}/entries/${lunch.id}/move`).set(as("ada")).send({ ...move, toBookId: randomUUID() }).expect(400);
    const moved = await request(h.http).post(`/api/v1/books/${home}/entries/${lunch.id}/move`).set(as("ada")).send(move).expect(200);
    expect(moved.body.data.entry).toMatchObject({ state: "moved", movedTo: { bookId: shop, bookName: "Side business" } });
    await request(h.http).post(`/api/v1/books/${home}/entries/${lunch.id}/move`).set(as("ada")).send(move).expect(200);

    expect(BigInt((await totals(home)).moneyOut)).toBe(BigInt(homeBefore.moneyOut) - 450000n);
    expect(BigInt((await totals(shop)).moneyOut)).toBe(BigInt(shopBefore.moneyOut) + 450000n);
    const there = (await request(h.http).get(`/api/v1/books/${shop}/entries/${move.newId}`).set(as("ada")).expect(200)).body.data.entry;
    // Category names carry over when the other book has one; people are found or added by name.
    expect(there).toMatchObject({ amountMinor: "450000", note: "Staff lunch", person: { name: "Mama Put" }, category: { name: "Food and market" }, movedFrom: { bookId: home, bookName: "Home" }, source: "moved" });
    // Bola is in Home only: she can't see the side business.
    await request(h.http).get(`/api/v1/books/${shop}/entries/${move.newId}`).set(as("bola")).expect(404);
  });

  it("lists newest first, a page at a time, filtered by kind and dates", async () => {
    const book = await makeBook("Paging");
    for (let day = 1; day <= 5; day += 1) await add("ada", book, { kind: day % 2 ? "out" : "in", amountMinor: String(day * 100), occurredAt: at(day) }).expect(201);
    const first = (await request(h.http).get(`/api/v1/books/${book}/entries?limit=2`).set(as("ada")).expect(200)).body.data;
    expect(first.items.map((item: { amountMinor: string }) => item.amountMinor)).toEqual(["500", "400"]);
    const second = (await request(h.http).get(`/api/v1/books/${book}/entries?limit=2&cursor=${first.nextCursor}`).set(as("ada")).expect(200)).body.data;
    expect(second.items.map((item: { amountMinor: string }) => item.amountMinor)).toEqual(["300", "200"]);
    expect((await request(h.http).get(`/api/v1/books/${book}/entries?kind=in`).set(as("ada")).expect(200)).body.data.items).toHaveLength(2);
    expect((await request(h.http).get(`/api/v1/books/${book}/entries?from=2026-12-02&to=2026-12-03`).set(as("ada")).expect(200)).body.data.items).toHaveLength(2);
    await request(h.http).get(`/api/v1/books/${book}/entries?cursor=nonsense`).set(as("ada")).expect(400);
    expect((await request(h.http).post(`/api/v1/books/${book}/delete`).set(as("ada")).expect(409)).body.error.code).toBe("BOOK_NOT_EMPTY");
  });

  it("doesn't use up the day's records on a record the book refused", async () => {
    const book = dollars;
    await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{records_per_book_per_day}', '2') WHERE code = 'books_free'`);
    try {
      // Three refused records: another book's category, a future date, and a payback with nothing owed.
      await add("ada", book, { kind: "out", amountMinor: "100", categoryId: food, occurredAt: new Date().toISOString() }).expect(400);
      await add("ada", book, { kind: "out", amountMinor: "100", occurredAt: new Date(Date.now() + 86_400_000).toISOString() }).expect(400);
      await add("ada", book, { kind: "repay_in", amountMinor: "100", settlesEntryId: randomUUID(), occurredAt: new Date().toISOString() }).expect(400);
      await add("ada", book, { kind: "out", amountMinor: "100", occurredAt: new Date().toISOString() }).expect(201);
      await add("ada", book, { kind: "out", amountMinor: "200", occurredAt: new Date().toISOString() }).expect(201);
      await add("ada", book, { kind: "out", amountMinor: "300", occurredAt: new Date().toISOString() }).expect(402);
    } finally {
      await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{records_per_book_per_day}', '100') WHERE code = 'books_free'`);
    }
  });

  it("never pays back more than is owed, even when two paybacks are sent together", async () => {
    const lend = (await add("ada", home, { kind: "lend", amountMinor: "50000", personName: "Tunde" }).expect(201)).body.data.entry;
    const [first, second] = await Promise.all([
      add("ada", home, { kind: "repay_in", amountMinor: "50000", settlesEntryId: lend.id }),
      add("ada", home, { kind: "repay_in", amountMinor: "50000", settlesEntryId: lend.id }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 400]);
    expect((await request(h.http).get(`/api/v1/books/${home}/entries/${lend.id}`).set(as("ada")).expect(200)).body.data.entry.outstandingMinor).toBe("0");
  });

  it("stops new records at the plan's daily limit for a book, but never stops a correction", async () => {
    const book = await makeBook("Limited");
    await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{records_per_book_per_day}', '2') WHERE code = 'books_free'`);
    try {
      const first = (await add("ada", book, { kind: "out", amountMinor: "100", occurredAt: new Date().toISOString() }).expect(201)).body.data.entry;
      await add("ada", book, { kind: "out", amountMinor: "200", occurredAt: new Date().toISOString() }).expect(201);
      expect((await add("ada", book, { kind: "out", amountMinor: "300", occurredAt: new Date().toISOString() }).expect(402)).body.error.code).toBe("PLAN_LIMIT");
      await request(h.http)
        .post(`/api/v1/books/${book}/entries/${first.id}/correct`)
        .set(as("ada"))
        .send({ id: randomUUID(), replacement: { id: randomUUID(), kind: "out", amountMinor: "150", occurredAt: first.occurredAt } })
        .expect(200);
    } finally {
      await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{records_per_book_per_day}', '100') WHERE code = 'books_free'`);
    }
  });
});
