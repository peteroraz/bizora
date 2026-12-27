import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Help in My Books (ADR-127): searched in the person's own words, only My Books help, and each guide opens in place.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada finds how to record money she lent, in My Books help, without the shop's help", async ({ page }) => {
  const email = `ada-${Date.now()}@help-books.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }

  await page.goto("/me");
  await page.getByTestId("me-help-link").click();
  await expect(page.getByRole("heading", { name: "Help with My Books" })).toBeVisible();
  const help = page.getByTestId("me-help");
  // My Books guides, and the account help its screens share; nothing about selling.
  await expect(help.getByText("Start My Books and your first book")).toBeVisible();
  await expect(help.getByText("The screen lock, fingerprint, face and Bukzora PIN")).toBeVisible();
  await expect(help.getByText("Record a sale", { exact: true })).toHaveCount(0);

  await page.getByLabel("What do you want to do?").fill("my brother borrowed 20k from me");
  const hits = page.getByTestId("me-help-hits");
  await expect(hits.getByRole("button").first()).toContainText("Record money in, money out, lending and paying back");
  await hits.getByRole("button").first().click();
  const article = page.getByTestId("me-help-my-books-record");
  await expect(article).toBeVisible();
  await expect(article).toContainText("I lent");
  await page.screenshot({ path: test.info().outputPath("my-books-help.png"), fullPage: true });

  // Nothing in the guides: the question goes to Bukzora instead (ADR-130), and comes back with the reply.
  await page.getByLabel("What do you want to do?").fill("zxqv flibber");
  await page.getByRole("button", { name: "Ask Bukzora instead" }).click();
  const message = page.getByLabel("What happened?");
  await expect(message).toHaveValue(/I looked for help with: zxqv flibber/);
  await message.fill("I looked for help with: zxqv flibber. How do I share a book with my wife?");
  await page.getByRole("button", { name: "Send to Bukzora" }).click();
  const mine = page.getByTestId("me-support-message");
  await expect(mine).toContainText("How do I share a book with my wife?");
  await expect(mine).toContainText("Received");

  // A guide whose screen needs no book opens it.
  await page.locator("#help-my-books-start summary").click();
  await page.getByTestId("me-help-my-books-start").getByRole("link", { name: "Open it" }).click();
  await expect(page).toHaveURL(/\/me$/);
});
