import { expect, test } from "@playwright/test";
import postgres from "postgres";

// ADR-143: a landlord keeps a list of tenants in a book, starts a yearly rent collection, and marks who paid:
// in full, part, and once with no network. Each payment is money in, in the book's totals.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("a landlord collects rent from a pasted list of tenants, in full, in part, and with no network", async ({ page, context }) => {
  test.setTimeout(150_000);
  const email = `obi-${Date.now()}@collections.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Mr Obi", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const book = (await (await page.request.post("/api/v1/books", { data: { name: "Obi Lodge", type: "household_budget", currency: "NGN" } })).json()).data.book.id as string;

  // A list of tenants, pasted from WhatsApp and checked first.
  await page.goto(`/me/spaces/${book}`);
  await expect(page.getByTestId("book-collections-link")).toHaveAttribute("href", `/me/spaces/${book}/collections`);
  await page.goto(`/me/spaces/${book}/collections`);
  await expect(page.getByText("No collections yet")).toBeVisible();
  await page.getByTestId("new-list").click();
  await page.getByLabel("List name").fill("Tenants");
  await page.getByRole("button", { name: "Make the list" }).click();
  await expect(page.getByTestId("list-name")).toHaveText("Tenants");
  await page.getByLabel("Paste or type names").fill("1. Emeka Obi 08031234567\n2. Kemi Ade\n3. Musa Bello 0802 222 3333");
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByTestId("list-preview")).toContainText("3 people will be added");
  await page.getByRole("button", { name: "Add them" }).click();
  await expect(page.getByText("3 people added.")).toBeVisible();
  await expect(page.getByTestId("list-person")).toHaveCount(3);

  // Rent: ₦30,000 each, every year.
  await page.getByRole("link", { name: "Collections" }).click();
  await page.getByTestId("new-collection").click();
  await page.getByLabel("Name", { exact: true }).fill("Rent 2027");
  await page.getByLabel("Amount each (NGN)").fill("30,000");
  await page.getByLabel("How often").selectOption("yearly");
  await page.getByRole("button", { name: "Start the collection" }).click();
  await expect(page.getByTestId("collection-name")).toHaveText("Rent 2027");
  await expect(page.getByTestId("collection-totals")).toContainText("₦0.00 of ₦90,000.00 collected");
  const line = (name: string) => page.getByTestId("collection-due").filter({ hasText: name });

  // Emeka pays it all; Kemi pays half.
  await line("Emeka Obi").getByTestId("mark-paid").click();
  await expect(page.getByText("₦30,000.00 from Emeka Obi recorded.")).toBeVisible();
  await expect(line("Emeka Obi")).toContainText("Paid");
  await line("Kemi Ade").getByRole("button", { name: "Part" }).click();
  await line("Kemi Ade").getByLabel("Amount paid (NGN)").fill("15000");
  await line("Kemi Ade").getByRole("button", { name: "Record" }).click();
  await expect(line("Kemi Ade")).toContainText("Part paid");
  await expect(line("Kemi Ade")).toContainText("₦15,000.00 left");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // No network: Musa's payment waits on the phone, then goes in once.
  await context.setOffline(true);
  await line("Musa Bello").getByTestId("mark-paid").click();
  await expect(page.getByText("₦30,000.00 from Musa Bello kept on this phone.")).toBeVisible();
  await context.setOffline(false);
  await page.goto(`/me/spaces/${book}`);
  await expect(page.getByTestId("total-in")).toHaveText("₦75,000.00", { timeout: 30_000 });

  await page.goto(`/me/spaces/${book}/collections`);
  await expect(page.getByTestId("collection")).toContainText("₦75,000.00 of ₦90,000.00 collected");
  await expect(page.getByTestId("collection")).toContainText("2 paid · 1 part paid · 0 not paid");
  await page.getByTestId("collection").click();
  await page.getByRole("button", { name: "Not paid" }).click();
  await expect(page.getByText("No names match.")).toBeVisible();
});
