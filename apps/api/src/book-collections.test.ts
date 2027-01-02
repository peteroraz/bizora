import { randomUUID } from "node:crypto";
import { deflateRawSync, crc32 } from "node:zlib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));
const N = (naira: number) => String(naira * 100);

/** A one-sheet Excel file with a row of text cells per line. */
function xlsx(rows: string[][]) {
  const cell = (value: string, r: number, c: number) => `<c r="${String.fromCharCode(65 + c)}${r}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const files: Record<string, string> = {
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": "<workbook/>",
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => cell(value, r + 1, c)).join("")}</row>`).join("")}</sheetData></worksheet>`,
  };
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const packed = deflateRawSync(raw);
    const encoded = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw) >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(encoded.length, 26);
    locals.push(local, encoded, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(raw) >>> 0, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(encoded.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, encoded);
    offset += 30 + encoded.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(3, 8);
  end.writeUInt16LE(3, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** ADR-143: My Books collections: rent, dues and levies from a list kept in the book. */
describe("My Books collections: lists, rounds, and payments as Money in records (ADR-143)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let book = "";
  let other = "";
  let tenants = "";
  const B = (rest: string, space = book) => `/api/v1/books/${space}${rest}`;
  const pay = (who: string, body: Record<string, unknown>) => request(h.http).post(B("/entries")).set(as(who)).send({ id: randomUUID(), kind: "in", occurredAt: new Date().toISOString(), ...body });
  const open = async (id: string, who = "ada", query = "") => (await request(h.http).get(B(`/collections/${id}${query}`)).set(as(who)).expect(200)).body.data.collection;
  const line = (collection: { dues: { name: string }[] }, name: string) => collection.dues.find((due) => due.name === name) as { id: string; state: string; paidMinor: string; leftMinor: string | null; expectedMinor: string | null; payments: unknown[] };

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bayo", "chika"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@collections.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    book = (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name: "Obi Lodge", type: "household_budget", currency: "NGN" }).expect(201)).body.data.book.id;
    other = (await request(h.http).post("/api/v1/books").set(as("chika")).send({ name: "Chika's dues", type: "household_budget", currency: "NGN" }).expect(201)).body.data.book.id;
    for (const [who, role] of [["bayo", "contributor"]] as const) {
      const invite = await request(h.http).post(`/api/v1/spaces/${book}/invites`).set(as("ada")).send({ role }).expect(201);
      await request(h.http).post("/api/v1/space-invites/accept").set(as(who)).send({ token: invite.body.data.invite.token }).expect(201);
    }
  });

  afterAll(async () => {
    await h.close();
  });

  it("keeps a list of the book's people, from a pasted list, finding people already in the book", async () => {
    await pay("ada", { amountMinor: N(1000), personName: "Musa Bello" }).expect(201);
    await request(h.http).post(B("/lists")).set(as("bayo")).send({ name: "Tenants" }).expect(403);
    tenants = (await request(h.http).post(B("/lists")).set(as("ada")).send({ name: "Tenants" }).expect(201)).body.data.list.id;
    const text = "1. Emeka Obi 08031234567\n2. Musa Bello\n3. Kemi Ade 0802 222 3333\nEmeka Obi 08031234567\n4. 12345";
    const preview = (await request(h.http).post(B(`/lists/${tenants}/people`)).set(as("ada")).send({ text, dryRun: true }).expect(200)).body.data;
    expect(preview.added).toBe(0);
    expect(preview.preview).toEqual([
      { name: "Emeka Obi", phone: "+2348031234567", inBook: false },
      { name: "Musa Bello", phone: null, inBook: true },
      { name: "Kemi Ade", phone: "+2348022223333", inBook: false },
    ]);
    expect(preview.problems.map((problem: { problem: string }) => problem.problem).sort()).toEqual(["duplicate", "no_name"]);
    const saved = (await request(h.http).post(B(`/lists/${tenants}/people`)).set(as("ada")).send({ text }).expect(200)).body.data;
    expect(saved.added).toBe(3);
    expect(saved.list.people.map((person: { name: string }) => person.name)).toEqual(["Emeka Obi", "Musa Bello", "Kemi Ade"]);
    // Musa is the same person as before, not a second Musa.
    const { rows } = await h.client.query<{ n: number }>("SELECT count(*)::int AS n FROM book_people WHERE space_id = $1 AND name = 'Musa Bello'", [book]);
    expect(rows[0]!.n).toBe(1);
    const again = (await request(h.http).post(B(`/lists/${tenants}/people`)).set(as("ada")).send({ text: "Kemi Ade" }).expect(200)).body.data;
    expect(again).toMatchObject({ added: 0, already: 1 });
  });

  it("adds people from an Excel file uploaded to the book, skipping the headings", async () => {
    const dues = (await request(h.http).post(B("/lists")).set(as("ada")).send({ name: "Ozobo members, Kaduna" }).expect(201)).body.data.list.id;
    const file = xlsx([
      ["Name", "Phone"],
      ["Ngozi Eze", "08035556666"],
      ["Tunde Bakare", "08037778888"],
    ]);
    const uploaded = await request(h.http)
      .post(`/api/v1/spaces/${book}/evidence`)
      .set(as("ada"))
      .set("content-type", "application/octet-stream")
      .set("x-file-name", "members.xlsx")
      .send(file)
      .expect(201);
    const result = (await request(h.http).post(B(`/lists/${dues}/files/${uploaded.body.data.evidence.id}`)).set(as("ada")).send({}).expect(200)).body.data;
    expect(result.list.people.map((person: { name: string; phone: string }) => [person.name, person.phone])).toEqual([
      ["Ngozi Eze", "+2348035556666"],
      ["Tunde Bakare", "+2348037778888"],
    ]);
    const lists = (await request(h.http).get(B("/lists")).set(as("bayo")).expect(200)).body.data.items;
    expect(lists.map((list: { name: string; people: number }) => [list.name, list.people])).toEqual([
      ["Tenants", 3],
      ["Ozobo members, Kaduna", 2],
    ]);
  });

  it("collects a fixed amount: part payments, paid in full, never more than is left", async () => {
    const id = randomUUID();
    await request(h.http).post(B("/collections")).set(as("bayo")).send({ id, listId: tenants, name: "Rent", amountMinor: N(30000), repeat: "yearly", startsOn: lagosDay() }).expect(403);
    const created = await request(h.http).post(B("/collections")).set(as("ada")).send({ id, listId: tenants, name: "Rent", amountMinor: N(30000), repeat: "yearly", startsOn: lagosDay() }).expect(201);
    expect(created.body.data.collection.current).toMatchObject({ expectedMinor: N(90000), collectedMinor: "0", counts: { paid: 0, part: 0, not_paid: 3 } });
    // The same id again is the same collection; a different one with it is refused.
    expect((await request(h.http).post(B("/collections")).set(as("ada")).send({ id, listId: tenants, name: "Rent", amountMinor: N(30000), repeat: "yearly", startsOn: lagosDay() }).expect(201)).body.data.replayed).toBe(true);
    await request(h.http).post(B("/collections")).set(as("ada")).send({ id, listId: tenants, name: "Rent", amountMinor: N(1), repeat: "yearly", startsOn: lagosDay() }).expect(409);

    let rent = await open(id);
    const emeka = line(rent, "Emeka Obi");
    // A contributor records payments: they are ordinary Money in records.
    await pay("bayo", { amountMinor: N(15000), collectionDueId: emeka.id }).expect(201);
    rent = await open(id);
    expect(line(rent, "Emeka Obi")).toMatchObject({ state: "part", paidMinor: N(15000), leftMinor: N(15000) });
    await pay("bayo", { amountMinor: N(15001), collectionDueId: emeka.id }).expect(400);
    await pay("bayo", { amountMinor: N(15000), collectionDueId: emeka.id }).expect(201);
    await pay("bayo", { amountMinor: N(1), collectionDueId: emeka.id }).expect(400);
    rent = await open(id);
    expect(line(rent, "Emeka Obi")).toMatchObject({ state: "paid", paidMinor: N(30000), leftMinor: "0" });
    // Someone else's line, or money out, is refused.
    const musa = line(rent, "Musa Bello");
    const emekaPerson = (await request(h.http).get(B(`/lists/${tenants}`)).set(as("ada")).expect(200)).body.data.list.people.find((person: { name: string }) => person.name === "Emeka Obi").personId;
    await pay("ada", { amountMinor: N(100), collectionDueId: musa.id, personId: emekaPerson }).expect(400);
    await pay("ada", { kind: "out", amountMinor: N(100), collectionDueId: musa.id }).expect(400);
    expect(rent.period).toMatchObject({ collectedMinor: N(30000), counts: { paid: 1, part: 0, not_paid: 2 } });
    // The book's totals include the rent like any money in.
    const totals = (await request(h.http).get(B("")).set(as("ada")).expect(200)).body.data.totals;
    expect(totals.moneyIn).toBe(N(31000));
  });

  it("stops counting a removed payment, and keeps a corrected one on the same line", async () => {
    const [rent] = (await request(h.http).get(B("/collections")).set(as("ada")).expect(200)).body.data.items;
    let view = await open(rent.id);
    const kemi = line(view, "Kemi Ade");
    const paid = (await pay("ada", { amountMinor: N(10000), collectionDueId: kemi.id }).expect(201)).body.data.entry.id;
    // Corrected to ₦20,000: still Kemi's rent.
    await request(h.http)
      .post(B(`/entries/${paid}/correct`))
      .set(as("ada"))
      .send({ id: randomUUID(), reason: "Typed wrong", replacement: { id: randomUUID(), kind: "in", amountMinor: N(20000), occurredAt: new Date().toISOString() } })
      .expect(200);
    view = await open(rent.id);
    expect(line(view, "Kemi Ade")).toMatchObject({ state: "part", paidMinor: N(20000) });
    const replacement = (line(view, "Kemi Ade").payments[0] as { entryId: string }).entryId;
    await request(h.http).post(B(`/entries/${replacement}/correct`)).set(as("ada")).send({ id: randomUUID(), reason: "Bounced" }).expect(200);
    view = await open(rent.id);
    expect(line(view, "Kemi Ade")).toMatchObject({ state: "not_paid", paidMinor: "0", payments: [] });
  });

  it("takes any amount when there is none set, and a different amount for one person", async () => {
    const id = randomUUID();
    await request(h.http).post(B("/collections")).set(as("ada")).send({ id, listId: tenants, name: "Building levy", amountMinor: null, repeat: "once", startsOn: lagosDay() }).expect(201);
    let levy = await open(id);
    expect(levy.period.expectedMinor).toBeNull();
    await pay("ada", { amountMinor: N(500), collectionDueId: line(levy, "Musa Bello").id }).expect(201);
    levy = await open(id);
    expect(line(levy, "Musa Bello")).toMatchObject({ state: "paid", expectedMinor: null, leftMinor: null });
    // A fixed amount for Kemi only, never below what they paid.
    await request(h.http).patch(B(`/collections/${id}/dues/${line(levy, "Musa Bello").id}`)).set(as("ada")).send({ amountMinor: N(400) }).expect(400);
    await request(h.http).patch(B(`/collections/${id}/dues/${line(levy, "Kemi Ade").id}`)).set(as("ada")).send({ amountMinor: N(5000) }).expect(200);
    levy = await open(id);
    expect(line(levy, "Kemi Ade")).toMatchObject({ expectedMinor: N(5000), state: "not_paid" });
  });

  it("opens a round for each month since the start, with everyone on the list then", async () => {
    const id = randomUUID();
    const start = lagosDay(-70);
    await request(h.http).post(B("/collections")).set(as("ada")).send({ id, listId: tenants, name: "Service charge", amountMinor: N(2000), repeat: "monthly", startsOn: start }).expect(201);
    const view = await open(id);
    expect(view.periods.length).toBeGreaterThanOrEqual(3);
    expect(view.periods.at(-1).startsOn).toBe(start);
    expect(view.period.id).toBe(view.periods[0].id);
    expect(view.dues).toHaveLength(3);
    const earliest = await open(id, "ada", `?period=${view.periods.at(-1).id}`);
    expect(earliest.period.startsOn).toBe(start);
    // A newcomer joins the round now, not past ones; someone who leaves goes from the round now unless they paid.
    await request(h.http).post(B(`/lists/${tenants}/people`)).set(as("ada")).send({ text: "Bola Ige" }).expect(200);
    expect((await open(id)).dues).toHaveLength(4);
    expect((await open(id, "ada", `?period=${view.periods.at(-1).id}`)).dues).toHaveLength(3);
    const bola = (await request(h.http).get(B(`/lists/${tenants}`)).set(as("ada")).expect(200)).body.data.list.people.find((person: { name: string }) => person.name === "Bola Ige").personId;
    await request(h.http).delete(B(`/lists/${tenants}/people/${bola}`)).set(as("ada")).expect(200);
    expect((await open(id)).dues).toHaveLength(3);
  });

  it("stops taking payments once closed, and keeps what was paid", async () => {
    const [levy] = (await request(h.http).get(B("/collections")).set(as("ada")).expect(200)).body.data.items.filter((item: { name: string }) => item.name === "Building levy");
    await request(h.http).post(B(`/collections/${levy.id}/close`)).set(as("bayo")).send({}).expect(403);
    await request(h.http).post(B(`/collections/${levy.id}/close`)).set(as("ada")).send({}).expect(200);
    const view = await open(levy.id);
    expect(view.closed).toBe(true);
    expect(line(view, "Musa Bello").state).toBe("paid");
    await pay("ada", { amountMinor: N(100), collectionDueId: line(view, "Emeka Obi").id }).expect(400);
  });

  it("keeps each book's lists and collections to itself", async () => {
    await request(h.http).get(B(`/lists/${tenants}`, other)).set(as("chika")).expect(404);
    await request(h.http).get(B(`/lists/${tenants}`)).set(as("chika")).expect(404);
    const [rent] = (await request(h.http).get(B("/collections")).set(as("ada")).expect(200)).body.data.items;
    await request(h.http).get(B(`/collections/${rent.id}`, other)).set(as("chika")).expect(404);
    const view = await open(rent.id);
    // Another book can't pay this book's line.
    await request(h.http).post(B("/entries", other)).set(as("chika")).send({ id: randomUUID(), kind: "in", amountMinor: N(1), occurredAt: new Date().toISOString(), collectionDueId: line(view, "Musa Bello").id }).expect(400);
    await request(h.http).post(B("/collections", other)).set(as("chika")).send({ id: randomUUID(), listId: tenants, name: "Steal", amountMinor: null, repeat: "once", startsOn: lagosDay() }).expect(404);
  });
});
