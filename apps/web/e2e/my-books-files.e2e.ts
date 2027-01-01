import { randomBytes } from "node:crypto";
import { crc32, deflateRawSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// ADR-140: My Books records from a voice note and from an Excel sheet, several at once, each keeping the file as proof.
// The fake reader lists each line with "in" or "out" and an amount, and two records for any voice note.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

/** A tiny Excel file: one sheet, one text cell per row. */
function xlsx(rows: string[]) {
  const files: Record<string, string> = {
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": "<workbook/>",
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${rows.map((row, index) => `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr"><is><t>${row}</t></is></c></row>`).join("")}</sheetData></worksheet>`,
  };
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, "utf8");
    const packed = deflateRawSync(raw);
    const encoded = Buffer.from(name, "utf8");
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
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test("Ada turns an Excel sheet and a voice note into records, checks them, and each keeps the file", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `ada-${Date.now()}@files-books.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const book = (await (await page.request.post("/api/v1/books", { data: { name: "Okafor shop", type: "household_budget", currency: "NGN" } })).json()).data.book.id as string;

  // An Excel sheet with two payments and a total: two records to check.
  await page.goto(`/me/spaces/${book}`);
  await page.getByRole("link", { name: "Upload receipt or file" }).click();
  await expect(page.getByRole("heading", { name: "Upload a receipt or file" })).toBeVisible();
  await expect(page.getByText("Take a photo")).toBeVisible();
  await page.getByLabel("Choose a file", { exact: true }).setInputFiles({
    name: "December.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: xlsx(["in 150000 Salary", "out 25000 Market", "Total 175000"]),
  });
  await expect(page.getByRole("heading", { name: "Check the records" })).toBeVisible();
  await expect(page.getByTestId("file-records-note")).toContainText("Bukzora found 2 records in December.xlsx.");
  const records = page.getByTestId("file-record");
  await expect(records).toHaveCount(2);
  await expect(records.nth(0).getByLabel("Amount (NGN)")).toHaveValue("150,000");
  await expect(records.nth(1).getByLabel("Amount (NGN)")).toHaveValue("25,000");
  // The date came from nowhere in the sheet: it needs a look.
  await expect(records.nth(0).getByText("Please check").first()).toBeVisible();
  await records.nth(1).getByLabel("Category").selectOption({ label: "Food and market" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByTestId("file-records-save").click();
  await expect(page.getByTestId("total-in")).toHaveText("₦150,000.00");
  await expect(page.getByTestId("total-out")).toHaveText("₦25,000.00");

  // Each record keeps the sheet; it downloads.
  await page.getByTestId("book-records").getByRole("link", { name: /Market/ }).click();
  await expect(page.getByTestId("record-receipts")).toContainText("December.xlsx");
  const download = page.getByTestId("record-receipts").getByRole("link", { name: "Download" });
  const sheet = await page.request.get((await download.getAttribute("href"))!);
  expect(sheet.headers()["content-disposition"]).toContain("attachment");

  // A WhatsApp voice note: two records found, one kept, and the voice note plays on it.
  await page.getByRole("link", { name: "Okafor shop" }).click();
  await page.getByRole("link", { name: "Upload receipt or file" }).click();
  await page.getByLabel("Choose a file", { exact: true }).setInputFiles({ name: "PTT-20270101-WA0003.opus", mimeType: "audio/ogg", buffer: Buffer.concat([Buffer.from("OggS"), randomBytes(4096)]) });
  await expect(page.getByTestId("file-record")).toHaveCount(2);
  await page.getByTestId("file-record").nth(0).getByRole("checkbox", { name: "Save this" }).uncheck();
  await expect(page.getByTestId("file-records-save")).toHaveText("Save 1 record");
  await page.getByTestId("file-records-save").click();
  await expect(page.getByTestId("total-in")).toHaveText("₦170,000.00");
  await page.getByTestId("book-records").getByRole("link", { name: /Emeka/ }).click();
  await expect(page.getByTestId("record-voice-note")).toBeVisible();
  await expect(page.getByTestId("record-receipts")).toContainText("PTT-20270101-WA0003.opus");
});
