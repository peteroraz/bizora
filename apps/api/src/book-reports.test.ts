import { randomBytes, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { csvCell, minorToDecimal } from "./modules/mybooks/book-reports.service.js";
import { auth, boot, password, type Harness } from "./test-support.js";

/** Reads a stored ZIP the way an unzip tool does: from the central directory at the end. */
function unzip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files: Record<string, Buffer> = {};
  for (let n = 0; n < count; n += 1) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bytes = zip.subarray(start, start + size);
    expect(crc32(bytes) >>> 0).toBe(crc);
    files[name] = Buffer.from(bytes);
    at += 46 + nameLength;
  }
  return files;
}

describe("money for a spreadsheet (ADR-123)", () => {
  it("writes minor units as plain decimals, in the currency's own decimal places", () => {
    expect(minorToDecimal(2500000n, "NGN")).toBe("25000.00");
    expect(minorToDecimal("-905", "NGN")).toBe("-9.05");
    expect(minorToDecimal("5", "NGN")).toBe("0.05");
    expect(minorToDecimal("1500", "XOF")).toBe("1500");
    expect(minorToDecimal("12345", "KWD")).toBe("12.345");
  });

  it("keeps text that a spreadsheet would run as a formula as text, and quotes what needs it", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+234 803")).toBe("'+234 803");
    expect(csvCell("-5", { number: true })).toBe("-5");
    expect(csvCell("Rice, 2 bags")).toBe(`"Rice, 2 bags"`);
    expect(csvCell(null)).toBe("");
  });
});

describe("My Books reports and downloads (ADR-123)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  let book = "";
  let groceries = "";
  let transport = "";
  const receiptA = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(3000)]);
  const receiptB = Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(1500)]);

  const as = (who: string) => auth(people[who]!.token);
  const at = (day: string) => new Date(`${day}T10:00:00Z`).toISOString();
  const add = async (body: Record<string, unknown>) => (await request(h.http).post(`/api/v1/books/${book}/entries`).set(as("ada")).send({ id: randomUUID(), ...body }).expect(201)).body.data.entry.id as string;
  const upload = async (bytes: Buffer) => (await request(h.http).post(`/api/v1/spaces/${book}/evidence`).set(as("ada")).set("content-type", "application/octet-stream").send(bytes).expect(201)).body.data.evidence.id as string;
  const binary = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    res.on("end", () => callback(null, Buffer.concat(chunks)));
  };

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola", "chidi"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@reports.test`, password, displayName: name === "ada" ? "Ada Obi" : name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    book = (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name: "Home, Lagos", type: "household_budget", currency: "NGN" }).expect(201)).body.data.book.id as string;
    groceries = (await request(h.http).post(`/api/v1/books/${book}/categories`).set(as("ada")).send({ name: "Groceries" }).expect(201)).body.data.category.id as string;
    transport = (await request(h.http).post(`/api/v1/books/${book}/categories`).set(as("ada")).send({ name: "Transport" }).expect(201)).body.data.category.id as string;
    const invite = await request(h.http).post(`/api/v1/spaces/${book}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.body.data.invite.token }).expect(201);

    // A hand-made month, with November before it.
    await add({ kind: "in", amountMinor: "10000000", occurredAt: at("2026-11-20"), personName: "Emeka", categoryId: groceries });
    const lend = await add({ kind: "lend", amountMinor: "5000000", occurredAt: at("2026-11-25"), personName: "Bola", dueOn: "2026-12-01" });
    const receiptOnRent = await upload(receiptB);
    await add({ kind: "out", amountMinor: "3000000", occurredAt: at("2026-12-02"), categoryId: transport, note: "=SUM(A1)", evidenceIds: [receiptOnRent] });
    await add({ kind: "out", amountMinor: "2000000", occurredAt: at("2026-12-05"), categoryId: transport, personName: "Emeka" });
    const removed = await add({ kind: "out", amountMinor: "500000", occurredAt: at("2026-12-06"), categoryId: groceries });
    await request(h.http).post(`/api/v1/books/${book}/entries/${removed}/correct`).set(as("ada")).send({ id: randomUUID(), reason: "Typed twice" }).expect(200);
    const corrected = await add({ kind: "out", amountMinor: "800000", occurredAt: at("2026-12-07"), categoryId: groceries, reference: "Rice, 2 bags" });
    await request(h.http)
      .post(`/api/v1/books/${book}/entries/${corrected}/correct`)
      .set(as("ada"))
      .send({ id: randomUUID(), replacement: { id: randomUUID(), kind: "out", amountMinor: "900000", occurredAt: at("2026-12-07"), categoryId: groceries, reference: "Rice, 2 bags" } })
      .expect(200);
    await add({ kind: "repay_in", amountMinor: "2000000", occurredAt: at("2026-12-10"), settlesEntryId: lend });
    await add({ kind: "borrow", amountMinor: "1500000", occurredAt: at("2026-12-11"), personName: "Chika", dueOn: "2027-01-31" });
    const receiptOnPay = await upload(receiptA);
    await add({ kind: "in", amountMinor: "4000000", occurredAt: at("2026-12-12"), evidenceIds: [receiptOnPay] });
  }, 60_000);

  afterAll(async () => {
    await h.close();
  });

  it("adds up a period from records that stand, and what is owed now, overdue first", async () => {
    const report = (await request(h.http).get(`/api/v1/books/${book}/report?from=2026-12-01&to=2026-12-31`).set(as("ada")).expect(200)).body.data;
    expect(report.totals).toEqual({ moneyIn: "4000000", moneyOut: "5900000", difference: "-1900000", lent: "0", borrowed: "1500000", paidBackToYou: "2000000", youPaidBack: "0", records: 6 });
    expect(report.owed).toEqual({ owedToYou: "3000000", youOwe: "1500000", overdueToYou: "3000000", overdueYouOwe: "0" });
    expect(report.byCategory).toEqual([
      { categoryId: transport, name: "Transport", moneyIn: "0", moneyOut: "5000000", records: 2 },
      { categoryId: groceries, name: "Groceries", moneyIn: "0", moneyOut: "900000", records: 1 },
      { categoryId: null, name: null, moneyIn: "4000000", moneyOut: "0", records: 1 },
    ]);
    expect(report.byMonth).toEqual([{ month: "2026-12", moneyIn: "4000000", moneyOut: "5900000" }]);
    expect(report.byPerson).toEqual([
      { personId: expect.any(String), name: "Bola", moneyIn: "0", moneyOut: "0", owedToYou: "3000000", youOwe: "0" },
      { personId: expect.any(String), name: "Chika", moneyIn: "0", moneyOut: "0", owedToYou: "0", youOwe: "1500000" },
      { personId: expect.any(String), name: "Emeka", moneyIn: "0", moneyOut: "2000000", owedToYou: "0", youOwe: "0" },
    ]);

    const all = (await request(h.http).get(`/api/v1/books/${book}/report`).set(as("bola")).expect(200)).body.data;
    expect(all.byMonth).toEqual([
      { month: "2026-11", moneyIn: "10000000", moneyOut: "0" },
      { month: "2026-12", moneyIn: "4000000", moneyOut: "5900000" },
    ]);
    expect(all.totals).toMatchObject({ moneyIn: "14000000", lent: "5000000", records: 8 });
    await request(h.http).get(`/api/v1/books/${book}/report?from=2026-12-31&to=2026-12-01`).set(as("ada")).expect(400);
    await request(h.http).get(`/api/v1/books/${book}/report`).set(as("chidi")).expect(404);
  });

  it("downloads every record of the period as CSV, removed and corrected ones marked, formulas kept as text", async () => {
    const res = await request(h.http).get(`/api/v1/books/${book}/export.csv?from=2026-12-01&to=2026-12-31`).set(as("ada")).expect(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toContain('filename="Home-Lagos-2026-12-01-to-2026-12-31.csv"');
    const lines = (res.text as string).replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Date,Time,Type,Amount,Currency,Category,Person,Reference,Note,Due date,Status,Receipts,Added by,Record ID");
    expect(lines).toHaveLength(9);
    expect(lines[1]).toMatch(/^2026-12-02,11:00,Money out,30000\.00,NGN,Transport,,,'=SUM\(A1\),,Stands,1,Ada Obi,[0-9a-f-]{36}$/);
    expect(lines.filter((line) => line.includes(",Removed,"))).toHaveLength(1);
    expect(lines.filter((line) => line.includes(',"Rice, 2 bags",'))).toEqual([expect.stringContaining("8000.00"), expect.stringContaining("9000.00")]);
    expect(lines.find((line) => line.includes("8000.00"))).toContain("Corrected (replaced)");
    expect(lines.find((line) => line.startsWith("2026-12-11"))).toContain("I borrowed,15000.00,NGN,,Chika,,,2027-01-31,Stands");
    // A viewer reads but doesn't download; someone else never finds the book.
    await request(h.http).get(`/api/v1/books/${book}/export.csv`).set(as("bola")).expect(403);
    await request(h.http).get(`/api/v1/books/${book}/export.csv`).set(as("chidi")).expect(404);
  });

  it("makes a statement with a running balance from the start of the period", async () => {
    const statement = (await request(h.http).get(`/api/v1/books/${book}/statement?from=2026-12-01&to=2026-12-31`).set(as("ada")).expect(200)).body.data;
    expect(statement).toMatchObject({ book: { name: "Home, Lagos", currency: "NGN", owner: "Ada Obi" }, period: { from: "2026-12-01", to: "2026-12-31" }, opening: "5000000", received: "7500000", paidOut: "5900000", closing: "6600000" });
    expect(statement.lines.map((line: { day: string; balance: string }) => [line.day, line.balance])).toEqual([
      ["2026-12-02", "2000000"],
      ["2026-12-05", "0"],
      ["2026-12-07", "-900000"],
      ["2026-12-10", "1100000"],
      ["2026-12-11", "2600000"],
      ["2026-12-12", "6600000"],
    ]);
    await request(h.http).get(`/api/v1/books/${book}/statement`).set(as("bola")).expect(403);
  });

  it("downloads the receipts as a ZIP of the originals, byte for byte, with a list of which record each belongs to", async () => {
    const res = await request(h.http).get(`/api/v1/books/${book}/receipts.zip?from=2026-12-01&to=2026-12-31`).set(as("ada")).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const files = unzip(res.body as Buffer);
    expect(Object.keys(files).sort()).toEqual(["2026-12-02 Money out 30000.00.pdf", "2026-12-12 Money in 40000.00.jpg", "receipts.csv"]);
    expect(files["2026-12-02 Money out 30000.00.pdf"]!.equals(receiptB)).toBe(true);
    expect(files["2026-12-12 Money in 40000.00.jpg"]!.equals(receiptA)).toBe(true);
    const index = files["receipts.csv"]!.toString("utf8");
    expect(index).toContain("2026-12-12 Money in 40000.00.jpg,2026-12-12,Money in,40000.00,NGN");
    // The report says beforehand what the download will hold, so the screen can say "no receipts" without trying.
    const report = (await request(h.http).get(`/api/v1/books/${book}/report?from=2026-12-01&to=2026-12-31`).set(as("ada")).expect(200)).body.data;
    expect(report.receipts).toEqual({ files: 2, bytes: receiptA.length + receiptB.length, fitsOneDownload: true });
    const november = (await request(h.http).get(`/api/v1/books/${book}/report?from=2026-11-01&to=2026-11-30`).set(as("ada")).expect(200)).body.data;
    expect(november.receipts).toEqual({ files: 0, bytes: 0, fitsOneDownload: true });

    const none = await request(h.http).get(`/api/v1/books/${book}/receipts.zip?from=2026-11-01&to=2026-11-30`).set(as("ada")).expect(404);
    expect(none.body.error.code).toBe("NOTHING_TO_DOWNLOAD");
    await request(h.http).get(`/api/v1/books/${book}/receipts.zip`).set(as("bola")).expect(403);

    const audit = await h.client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE action = 'book.exported' AND entity_id = $1 ORDER BY created_at", [book]);
    expect(audit.rows.map((row) => JSON.parse(row.metadata_json).what)).toEqual(["csv", "statement", "receipts"]);
  });
});
