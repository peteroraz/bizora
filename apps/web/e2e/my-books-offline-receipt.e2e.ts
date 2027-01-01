import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

// Receipts with no network (ADR-128): a receipt chosen offline is kept on the phone, uploaded and read when the
// network is back, and goes into the book only when the person checks the record and saves it.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

/** Waits until the service worker has saved this screen on the phone. */
async function savedScreen(page: Page, path: string) {
  await expect
    .poll(
      () =>
        page.evaluate(async (screen) => {
          const pages = await caches.open("bizora-pages-v4");
          return Boolean(await pages.match(`${location.origin}${screen}`));
        }, path),
      { timeout: 30_000 },
    )
    .toBe(true);
}

const receipt = (name: string) => ({ name, mimeType: "image/jpeg", buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(4096)]) });

test("Ada chooses a receipt with no network; it is read when the network is back, and saved only when she checks it", async ({ page, context }) => {
  test.setTimeout(150_000);
  const email = `ada-${Date.now()}@offline-receipt.test`;
  const registered = await page.request.post("/api/v1/auth/register", {
    data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
    const made = await page.request.post("/api/v1/books", { data: { name: "Okafor household", type: "household_budget", currency: "NGN" } });
    const book = (await made.json()).data.book.id as string;

    // Online, the home and the book are opened once. The screens a receipt goes through are saved without opening them.
    await page.goto("/me");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await savedScreen(page, "/me/share");
    await savedScreen(page, `/me/spaces/${book}/records/new`);
    await page.getByRole("link", { name: /Okafor household/ }).click();
    await expect(page.getByTestId("total-out")).toHaveText("₦0.00");
    await savedScreen(page, `/me/spaces/${book}`);

    // No network: the receipt is kept on the phone, and the book says so.
    await context.setOffline(true);
    await page.getByRole("link", { name: "Upload receipt" }).click();
    await expect(page.getByText("With no network, photos and PDFs are kept on this phone")).toBeVisible();
    await page.getByLabel("Choose a file", { exact: true }).setInputFiles(receipt("gtb-transfer.jpg"));
    const kept = page.getByTestId("kept-receipts");
    await expect(kept).toContainText("gtb-transfer.jpg");
    await expect(kept).toContainText("Waiting for network");
    await expect(page.getByTestId("total-out")).toHaveText("₦0.00");

    // The network is back: uploaded and read by itself, then it waits for Ada. Nothing is in the book yet.
    await context.setOffline(false);
    await expect(kept).toContainText("Ready to check", { timeout: 45_000 });
    await expect(page.getByTestId("saved-copy")).toHaveCount(0);
    const [{ entries }] = await sql`SELECT count(*)::int AS entries FROM book_entries WHERE space_id = ${book}`;
    expect(entries).toBe(0);
    await page.getByRole("link", { name: "Check and save" }).click();
    await expect(page.getByTestId("prefill-note")).toContainText("Filled from your receipt.");
    await expect(page.getByLabel("Amount (NGN)")).toHaveValue("25,000");
    await expect(page.getByTestId("receipt-attached")).toBeVisible();
    await page.getByRole("button", { name: "Save record" }).click();
    await expect(page.getByTestId("total-out")).toHaveText("₦25,000.00");
    await expect(page.getByTestId("kept-receipts")).toHaveCount(0);
    const [{ attached }] = await sql`SELECT count(*)::int AS attached FROM evidence_links WHERE space_id = ${book}`;
    expect(attached).toBe(1);

    // From the home with no network: the receipt picks its book, waits on the phone, and can be removed.
    await page.goto("/me");
    await expect(page.getByRole("heading", { name: "My Books" })).toBeVisible();
    await context.setOffline(true);
    await page.getByLabel("Upload a receipt or file").setInputFiles(receipt("opay-receipt.jpg"));
    await expect(page.getByRole("heading", { name: "Which book is this for?" })).toBeVisible();
    await page.getByTestId("share-books").getByRole("link", { name: /Okafor household/ }).click();
    await expect(page.getByTestId("kept-receipts")).toContainText("opay-receipt.jpg");
    await page.getByTestId("kept-receipts").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Yes, remove it" }).click();
    await expect(page.getByTestId("kept-receipts")).toHaveCount(0);
    await context.setOffline(false);
  } finally {
    await sql.end();
  }
});
