import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// My Books reports and downloads (ADR-123): the month's totals, the spreadsheet, the statement and the receipts.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada sees her month added up, downloads the records and receipts, and prints a statement", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `ada-${Date.now()}@reports-books.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const made = await page.request.post("/api/v1/books", { data: { name: "Okafor household", type: "household_budget", currency: "NGN" } });
  const book = (await made.json()).data.book.id as string;
  const loaded = (await (await page.request.get(`/api/v1/books/${book}`)).json()).data;
  const food = (loaded.categories as { id: string; name: string }[]).find((category) => category.name === "Food and market")!.id;
  const receipt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2048)]);
  const evidence = (await (await page.request.post(`/api/v1/spaces/${book}/evidence`, { headers: { "content-type": "application/octet-stream" }, data: receipt })).json()).data.evidence.id;
  const now = new Date().toISOString();
  const add = async (data: Record<string, unknown>) => expect((await page.request.post(`/api/v1/books/${book}/entries`, { data: { id: randomUUID(), occurredAt: now, ...data } })).status()).toBe(201);
  await add({ kind: "in", amountMinor: "15000000", note: "Salary" });
  await add({ kind: "out", amountMinor: "2500000", categoryId: food, personName: "Mama Nkechi", evidenceIds: [evidence] });
  await add({ kind: "lend", amountMinor: "1000000", personName: "Bola" });

  await page.goto(`/me/spaces/${book}`);
  await page.getByTestId("book-reports-link").click();
  await expect(page.getByRole("heading", { name: "Reports and downloads" })).toBeVisible();
  await expect(page.getByTestId("report-in")).toHaveText("₦150,000.00");
  await expect(page.getByTestId("report-out")).toHaveText("₦25,000.00");
  await expect(page.getByTestId("report-difference")).toHaveText("₦125,000.00");
  await expect(page.getByTestId("report-owed-to-you")).toHaveText("₦10,000.00");
  await expect(page.getByTestId("report-categories")).toContainText("Food and market");
  await expect(page.getByTestId("report-people")).toContainText("Owes you ₦10,000.00");
  await expect(page.getByTestId("receipts-count")).toContainText("1 receipt");
  await page.screenshot({ path: test.info().outputPath("reports.png"), fullPage: true });

  // The spreadsheet: one row per record, in the book's own words.
  const csvDownload = page.waitForEvent("download");
  await page.getByTestId("download-csv").click();
  const csv = await csvDownload;
  expect(csv.suggestedFilename()).toMatch(/^Okafor-household-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile((await csv.path())!, "utf8");
  expect(text.split("\r\n").filter(Boolean)).toHaveLength(4);
  expect(text).toContain("Money out,25000.00,NGN,Food and market,Mama Nkechi");

  // The receipts: the original file, byte for byte, inside a ZIP.
  const zipDownload = page.waitForEvent("download");
  await page.getByTestId("download-zip").click();
  const zip = await zipDownload;
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
  const bytes = await readFile((await zip.path())!);
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(bytes.includes(receipt)).toBe(true);

  // The statement: brought forward, each record with its balance, and the balance at the end.
  await page.getByTestId("open-statement").click();
  await expect(page.getByRole("heading", { name: "Statement: Okafor household" })).toBeVisible();
  await expect(page.getByTestId("statement-opening")).toHaveText("₦0.00");
  await expect(page.getByTestId("statement-closing")).toHaveText("₦115,000.00");
  await expect(page.getByTestId("statement-list").getByRole("listitem")).toHaveCount(3);
  await page.screenshot({ path: test.info().outputPath("statement.png"), fullPage: true });
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("statement-table")).toBeVisible();
  await expect(page.getByTestId("statement-print")).toBeHidden();
  await page.screenshot({ path: test.info().outputPath("statement-print.png"), fullPage: true });
});
