import { randomBytes, randomUUID } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { DOCX_TYPE, XLSX_TYPE } from "@bizora/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isOldOfficeFile, sniffEvidenceType } from "./modules/evidence/evidence-store.js";
import { excelDay, FILE_TEXT_MAX_CHARS, fileText, FileTextError } from "./modules/evidence/file-text.js";
import { cleanRecordsFile } from "./modules/mybooks/records-file-reader.js";
import { auth, boot, password, type Harness } from "./test-support.js";

/** A ZIP as Word and Excel write them: deflated entries (or stored), with a central directory. */
function zip(files: Record<string, string | Buffer>, options: { deflate?: boolean; lieAboutSize?: number } = {}) {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const packed = options.deflate === false ? raw : deflateRawSync(raw);
    const method = options.deflate === false ? 0 : 8;
    const nameBytes = Buffer.from(name, "utf8");
    const size = options.lieAboutSize ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw) >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(crc32(raw) >>> 0, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const docx = (body: string) => zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>` });
const xlsx = (sheets: string[], shared: string[] = []) =>
  zip({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": "<workbook/>",
    "xl/sharedStrings.xml": `<sst>${shared.map((text) => `<si><t>${text}</t></si>`).join("")}</sst>`,
    ...Object.fromEntries(sheets.map((rows, index) => [`xl/worksheets/sheet${index + 1}.xml`, `<worksheet><sheetData>${rows}</sheetData></worksheet>`])),
  });

describe("files read into records: what they are, and their words (ADR-140)", () => {
  it("knows voice notes, Word, Excel and CSV by their bytes, and never by name alone", () => {
    expect(sniffEvidenceType(Buffer.concat([Buffer.from("OggS"), randomBytes(64)]))).toBe("audio/ogg");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from("ID3"), randomBytes(64)]))).toBe("audio/mpeg");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), randomBytes(64)]))).toBe("audio/mpeg");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), randomBytes(16)]))).toBe("audio/wav");
    expect(sniffEvidenceType(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), randomBytes(16)]))).toBe("audio/mp4");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), randomBytes(16)]))).toBe("audio/webm");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from("#!AMR\n"), randomBytes(16)]))).toBe("audio/amr");
    expect(sniffEvidenceType(Buffer.concat([Buffer.from([0xff, 0xf1, 0x50, 0x80]), randomBytes(16)]))).toBe("audio/aac");
    expect(sniffEvidenceType(docx("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>"))).toBe(DOCX_TYPE);
    expect(sniffEvidenceType(xlsx(["<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>x</t></is></c></row>"]))).toBe(XLSX_TYPE);
    // Any other ZIP is refused.
    expect(sniffEvidenceType(zip({ "evil.exe": "MZ" }))).toBeNull();
    // CSV is text: it needs its .csv name and readable text.
    expect(sniffEvidenceType(Buffer.from("date,amount\n2026-12-01,5000\n"), "bank.csv")).toBe("text/csv");
    expect(sniffEvidenceType(Buffer.from("date,amount\n2026-12-01,5000\n"))).toBeNull();
    expect(sniffEvidenceType(Buffer.from([0x00, 0x01, 0x02, 0xff]), "bad.csv")).toBeNull();
    expect(sniffEvidenceType(Buffer.from("<html><script>alert(1)</script></html>"), "page.csv.html")).toBeNull();
    expect(isOldOfficeFile(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]))).toBe(true);
  });

  it("takes a Word file's words: paragraphs on lines, table cells apart, nothing else", () => {
    const { text } = fileText(
      docx('<w:p><w:r><w:t>Invoice for Ada &amp; Sons</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cement</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>out 25000</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'),
      DOCX_TYPE,
    );
    expect(text).toContain("Invoice for Ada & Sons");
    expect(text).toMatch(/Cement\s*\n?\s*\t?\s*out 25000/);
    expect(text).not.toContain("<");
  });

  it("takes an Excel file's rows, every sheet, with day counts in date columns written as days", () => {
    const sheet1 = [
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>',
      '<row r="2"><c r="A2"><v>46357</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>150000</v></c></row>',
      '<row r="3"><c r="A3"><v>46358</v></c><c r="C3"><v>25000</v></c></row>',
    ].join("");
    const sheet2 = '<row r="1"><c r="B1" t="inlineStr"><is><t>Second sheet</t></is></c></row>';
    const { text } = fileText(xlsx([sheet1, sheet2], ["Date", "What", "Amount", "Salary"]), XLSX_TYPE);
    expect(text).toContain("Date\tWhat\tAmount");
    expect(text).toContain(`${excelDay(46357)}\tSalary\t150000`);
    expect(excelDay(46357)).toBe("2026-12-01");
    // An empty cell keeps its place.
    expect(text).toContain(`${excelDay(46358)}\t\t25000`);
    expect(text).toContain("Sheet 2\n\tSecond sheet");
  });

  it("refuses broken and oversized files, and cuts very long ones", () => {
    expect(() => fileText(Buffer.from("PK\u0003\u0004 broken"), XLSX_TYPE)).toThrow(FileTextError);
    expect(() => fileText(zip({ "word/other.xml": "<x/>" }), DOCX_TYPE)).toThrow(FileTextError);
    // A ZIP claiming a huge unpacked part is refused before it is unpacked.
    expect(() => fileText(zip({ "word/document.xml": "<w:p/>" }, { lieAboutSize: 500 * 1024 * 1024 }), DOCX_TYPE)).toThrow(FileTextError);
    // A real bomb (tiny packed, huge unpacked) stops at the limit.
    expect(() => fileText(zip({ "word/document.xml": Buffer.alloc(60 * 1024 * 1024, 0x61) }, { lieAboutSize: 10 }), DOCX_TYPE)).toThrow(FileTextError);
    const long = fileText(Buffer.from(`${"in 5000 Salary\n".repeat(10_000)}`), "text/csv");
    expect(long.cut).toBe(true);
    expect(long.text.length).toBe(FILE_TEXT_MAX_CHARS);
    expect(fileText(Buffer.from("\uFEFFdate,amount\r\n2026-12-01,5000"), "text/csv").text).toBe("date,amount\n2026-12-01,5000");
  });

  it("keeps clean records only, at most 50, and says when there were more", () => {
    const record = (amount: string | null, kind: string | null) => ({ kind: { value: kind, sure: true }, amount: { value: amount, sure: true }, date: { value: "2026-12-20", sure: true }, personName: { value: null, sure: false }, category: { value: null, sure: false }, note: { value: "x", sure: true } });
    const found = cleanRecordsFile({ records: [record("5000", "in"), record(null, null), record("plenty", "steal"), record("200", "out")], more: false }, { today: "2026-12-20", currency: "NGN", categoryIds: [] });
    expect(found.records.map((item) => [item.kind.value, item.amount.value])).toEqual([
      ["in", "500000"],
      ["out", "20000"],
    ]);
    expect(found.more).toBe(false);
    const many = cleanRecordsFile({ records: Array.from({ length: 60 }, () => record("100", "out")), more: false }, { today: "2026-12-20", currency: "NGN", categoryIds: [] });
    expect(many.records).toHaveLength(50);
    expect(many.more).toBe(true);
    expect(cleanRecordsFile("nonsense", { today: "2026-12-20", currency: "NGN", categoryIds: [] })).toEqual({ records: [], more: false });
  });
});

describe("My Books records from a voice note, Word, Excel or CSV file (ADR-140)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  let book = "";
  const as = (who: string) => auth(people[who]!.token);
  const upload = (who: string, bytes: Buffer, name?: string) => {
    const call = request(h.http).post(`/api/v1/spaces/${book}/evidence`).set(as(who)).set("content-type", "application/octet-stream");
    return (name ? call.set("x-file-name", encodeURIComponent(name)) : call).send(bytes);
  };
  const readFile = (who: string, evidence: string) => request(h.http).post(`/api/v1/books/${book}/files/${evidence}/read`).set(as(who));
  const save = (body: object) => request(h.http).post(`/api/v1/books/${book}/entries`).set(as("ada")).send({ id: randomUUID(), occurredAt: new Date().toISOString(), ...body });

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@files.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    book = (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name: "Shop money", type: "household_budget", currency: "NGN" }).expect(201)).body.data.book.id;
    const invite = await request(h.http).post(`/api/v1/spaces/${book}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.body.data.invite.token }).expect(201);
  });

  afterAll(async () => {
    await h.close();
  });

  it("reads an Excel sheet into several records, each saved from a file with the sheet kept as its proof", async () => {
    const sheet = xlsx(['<row r="1"><c r="A1" t="inlineStr"><is><t>in 150000 Salary</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>out 25000 Market</t></is></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Total 175000</t></is></c></row>']);
    const uploaded = (await upload("ada", sheet, "December.xlsx").expect(201)).body.data.evidence;
    expect(uploaded).toMatchObject({ contentType: XLSX_TYPE, originalName: "December.xlsx" });
    // A sheet is not a receipt.
    await request(h.http).post(`/api/v1/spaces/${book}/evidence/${uploaded.id}/read`).set(as("ada")).expect(400);
    // A viewer can't read files into records.
    await readFile("bola", uploaded.id).expect(403);

    const reading = (await readFile("ada", uploaded.id).expect(200)).body.data.reading;
    expect(reading.more).toBe(false);
    expect(reading.records.map((record: { fields: { kind: { value: string }; amount: { value: string } } }) => [record.fields.kind.value, record.fields.amount.value])).toEqual([
      ["in", "15000000"],
      ["out", "2500000"],
    ]);
    const { rows } = await h.client.query("SELECT target, part, evidence_id FROM evidence_extractions WHERE evidence_id = $1 ORDER BY part", [uploaded.id]);
    expect(rows).toEqual([
      { target: "money_records_file", part: 0, evidence_id: uploaded.id },
      { target: "money_records_file", part: 1, evidence_id: uploaded.id },
    ]);

    const [first, second] = reading.records as { id: string }[];
    const one = (await save({ kind: "in", amountMinor: "15000000", note: "Salary", evidenceIds: [uploaded.id], readingId: first!.id }).expect(201)).body.data.entry;
    // The same file on a second record: the person said it covers both.
    const two = (await save({ kind: "out", amountMinor: "2500000", note: "Market", evidenceIds: [uploaded.id], allowRepeatReceipt: true, readingId: second!.id }).expect(201)).body.data.entry;
    for (const entry of [one, two]) {
      expect(entry.source).toBe("file");
      expect(entry.receipts).toEqual([expect.objectContaining({ id: uploaded.id, contentType: XLSX_TYPE, originalName: "December.xlsx" })]);
    }
    // The kept file downloads as itself.
    const file = await request(h.http).get(`/api/v1/spaces/${book}/evidence/${uploaded.id}`).set(as("bola")).expect(200);
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="proof-[0-9a-f]{8}\.xlsx"$/);
  });

  it("reads a voice note and a Word file; a voice note plays in the browser and is kept", async () => {
    const voice = (await upload("ada", Buffer.concat([Buffer.from("OggS"), randomBytes(4096)]), "PTT-20261231.opus").expect(201)).body.data.evidence;
    expect(voice.contentType).toBe("audio/ogg");
    expect((await readFile("ada", voice.id).expect(200)).body.data.reading.records).toHaveLength(2);
    const played = await request(h.http).get(`/api/v1/spaces/${book}/evidence/${voice.id}`).set(as("ada")).expect(200);
    expect(played.headers["content-type"]).toBe("audio/ogg");
    expect(played.headers["content-disposition"]).toMatch(/^inline; filename="proof-[0-9a-f]{8}\.ogg"$/);

    const word = (await upload("ada", docx("<w:p><w:r><w:t>out 8000 Generator fuel</w:t></w:r></w:p>")).expect(201)).body.data.evidence;
    const records = (await readFile("ada", word.id).expect(200)).body.data.reading.records;
    expect(records).toHaveLength(1);
    expect(records[0].fields.note.value).toBe("Generator fuel");
  });

  it("reads a CSV by its name, refuses old Word files and photos sent to the file reader", async () => {
    const csv = (await upload("ada", Buffer.from("What,Amount\nin 4000 Tips\n"), "tips.csv").expect(201)).body.data.evidence;
    expect(csv.contentType).toBe("text/csv");
    expect((await readFile("ada", csv.id).expect(200)).body.data.reading.records).toHaveLength(1);
    const old = await upload("ada", Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), randomBytes(512)]), "old.doc").expect(415);
    expect(old.body.error.message).toContain(".docx or .xlsx");
    const photo = (await upload("ada", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(1024)])).expect(201)).body.data.evidence;
    await readFile("ada", photo.id).expect(400);
    await readFile("ada", randomUUID()).expect(404);
  });
});
