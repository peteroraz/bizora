import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Request confirmation on a Money Out record (ADR-117): Ada makes a link, Emeka answers it in his own browser with no
// account, and Ada sees "Acknowledged by the recipient" on the record and can print it.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada asks Emeka to confirm a payment; his answer shows on the record and prints as an acknowledgement", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const email = `ada-${Date.now()}@confirm-books.test`;
  expect((await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } })).status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const book = (await (await page.request.post("/api/v1/books", { data: { name: "Building", type: "building_project", currency: "NGN" } })).json()).data.book.id as string;
  const receipt = (await (await page.request.post(`/api/v1/spaces/${book}/evidence`, { headers: { "content-type": "application/octet-stream" }, data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(1024)]) })).json()).data.evidence.id;
  const entry = await page.request.post(`/api/v1/books/${book}/entries`, {
    data: { id: randomUUID(), kind: "out", amountMinor: "2500000", occurredAt: new Date(Date.UTC(2026, 11, 16, 13)).toISOString(), personName: "Emeka Hardware", reference: "100004261216140512345678904321", evidenceIds: [receipt] },
  });
  const entryId = (await entry.json()).data.entry.id as string;

  await page.goto(`/me/spaces/${book}/records/${entryId}`);
  await page.getByRole("button", { name: "Request confirmation" }).click();
  await expect(page.getByLabel("Their name, as you know them")).toHaveValue("Emeka Hardware");
  await page.getByLabel("Their WhatsApp number (you can leave it empty)").fill("0803 123 4567");
  await page.getByLabel("Show my receipt on the link").check();
  await page.getByRole("button", { name: "Make the link" }).click();
  const made = page.getByTestId("new-link");
  await expect(made).toContainText("The link for Emeka Hardware is ready.");
  const url = await made.getByRole("textbox", { name: "Confirmation link" }).inputValue();
  expect(url).toMatch(/\/c#[A-Za-z0-9_-]{40,}$/);
  const whatsApp = await made.getByRole("link", { name: "Send on WhatsApp" }).getAttribute("href");
  expect(whatsApp).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/);
  expect(decodeURIComponent(whatsApp!)).toContain("please confirm if you received ₦25,000.00 from me");
  await expect(page.getByTestId("record-links")).toContainText("Waiting for Emeka Hardware to answer.");

  await page.getByRole("link", { name: "Building" }).click();
  await expect(page.getByTestId("book-links")).toContainText("Emeka Hardware");

  // Emeka, in his own browser, with no account.
  const emeka = await browser.newContext({ viewport: { width: 360, height: 780 } });
  try {
    const his = await emeka.newPage();
    await his.goto(url.replace(/^https?:\/\/[^/]+/, ""));
    const card = his.getByTestId("confirm-page");
    await expect(card.getByTestId("confirm-claim")).toHaveText("Ada Okafor says they sent you ₦25,000.00 on 16 Dec 2026.");
    await expect(card.getByTestId("confirm-receipt").getByRole("img")).toBeVisible();
    await card.getByLabel("Yes, I received it").check();
    await card.getByLabel("Type your full name").fill("Emeka Obi");
    await card.getByLabel(/I confirm this is true/).check();
    await card.getByRole("button", { name: "Send my answer" }).click();
    await expect(card.getByTestId("confirm-done")).toBeVisible();
  } finally {
    await emeka.close();
  }

  // Ada sees the answer on the record, never called "verified", and can print it.
  await page.goto(`/me/spaces/${book}/records/${entryId}`);
  const links = page.getByTestId("record-links");
  await expect(links).toContainText("Acknowledged by the recipient");
  await expect(links).toContainText("They received it");
  await expect(links).toContainText("Answered by link");
  await expect(page.getByText(/verified/i)).toHaveCount(0);
  await links.getByRole("link", { name: "Download the acknowledgement" }).click();
  await expect(page.getByTestId("acknowledgement")).toHaveText("Acknowledged by the recipient");
  await expect(page.getByText("Emeka Obi")).toBeVisible();
  await expect(page.getByText("It is not a bank confirmation or proof of payment.")).toBeVisible();

  await page.goto(`/me/spaces/${book}`);
  await expect(page.getByTestId("book-links")).toHaveCount(0);
});
