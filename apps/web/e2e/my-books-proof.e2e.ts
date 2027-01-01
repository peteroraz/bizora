import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Proof on records (ADR-118): upload from the My Books home and choose the book,
// attach proof to a typed record, and add proof to a record later.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada chooses the book for an uploaded invoice, attaches proof to a typed record, and adds proof later", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `ada-${Date.now()}@proof-books.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const other = await page.request.post("/api/v1/books", { data: { name: "Church building fund", type: "building_project", currency: "NGN" } });
  expect(other.status()).toBe(201);
  const made = await page.request.post("/api/v1/books", { data: { name: "Okafor household", type: "household_budget", currency: "NGN" } });
  const book = (await made.json()).data.book.id as string;
  const receipt = { name: "gtb-transfer.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(4096)]) };
  const invoice = { name: "welder-invoice.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), randomBytes(2048)]) };
  const photo = { name: "loan-handover.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(3072)]) };

  // From the My Books home: upload first, then choose which book it belongs to.
  await page.goto("/me");
  await page.getByLabel("Upload a receipt or file").setInputFiles(receipt);
  await expect(page.getByRole("heading", { name: "Which book is this for?" })).toBeVisible();
  await expect(page.getByTestId("share-file")).toHaveText("File: gtb-transfer.jpg");
  await expect(page.getByRole("link", { name: /Church building fund/ })).toBeVisible();
  await page.getByRole("link", { name: /Okafor household/ }).click();
  await expect(page.getByTestId("prefill-note")).toContainText("Filled from your receipt.");
  await expect(page.getByLabel("Amount (NGN)")).toHaveValue("25,000");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-out")).toHaveText("₦25,000.00");

  // A typed record with an invoice attached before saving.
  await page.getByTestId("add-buttons").getByRole("link", { name: "Money out" }).click();
  await page.getByLabel("Amount (NGN)").fill("40000");
  await page.getByLabel("To whom (you can leave it empty)").fill("Musa the welder");
  await page.getByLabel("Attach a receipt, photo, voice note or file").setInputFiles(invoice);
  await expect(page.getByTestId("proof-picker")).toContainText("welder-invoice.pdf");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-out")).toHaveText("₦65,000.00");
  await page.getByTestId("book-records").getByRole("link", { name: /Musa the welder/ }).click();
  await expect(page.getByTestId("record-receipts")).toContainText("Receipt uploaded by Ada Okafor");
  const view = page.getByTestId("record-receipts").getByRole("link", { name: "View" });
  const file = await page.request.get((await view.getAttribute("href"))!);
  expect(file.headers()["content-type"]).toBe("application/pdf");

  // A record saved without proof gets it later, from the record page.
  await page.goto(`/me/spaces/${book}`);
  await page.getByTestId("add-buttons").getByRole("link", { name: "I lent" }).click();
  await page.getByLabel("Amount (NGN)").fill("10000");
  await page.getByLabel(/To whom|Who/).first().fill("Uche");
  await page.getByRole("button", { name: "Save record" }).click();
  await page.getByTestId("book-records").getByRole("link", { name: /Uche/ }).click();
  await expect(page.getByText("No proof on this record yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add proof" }).click();
  await page.getByLabel("Attach a receipt, photo, voice note or file").setInputFiles(photo);
  await expect(page.getByTestId("record-receipts")).toContainText("Receipt uploaded by Ada Okafor");
  await page.reload();
  await expect(page.getByTestId("record-receipts")).toContainText("Receipt uploaded by Ada Okafor");
});
