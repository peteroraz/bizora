import { expect, test } from "@playwright/test";
import postgres from "postgres";

// My Books records (ADR-114) on a small phone: add, lend and get paid back, correct, move and remove.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada records her spending, lends to Uche, corrects a mistake, moves a record and removes one", async ({ page }) => {
  const email = `ada-${Date.now()}@records.test`;
  const registered = await page.request.post("/api/v1/auth/register", {
    data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const book = async (name: string, type: string) => {
    const made = await page.request.post("/api/v1/books", { data: { name, type, currency: "NGN" } });
    expect(made.status()).toBe(201);
    return (await made.json()).data.book.id as string;
  };
  const home = await book("Okafor household", "household_budget");
  await book("Side business", "other");

  await page.goto(`/me/spaces/${home}`);
  await expect(page.getByText("No records yet.")).toBeVisible();
  // A book never pretends to be a bank account.
  await expect(page.getByTestId("total-meaning")).toHaveText("These totals come from the records you added. They are not a bank balance.");

  // Money out, with a new person and a category.
  await page.getByRole("link", { name: "Money out" }).click();
  await expect(page.getByRole("heading", { name: "Money out" })).toBeVisible();
  await page.getByLabel("Amount (NGN)").fill("2,500");
  await page.getByLabel("To whom (you can leave it empty)").fill("Mama Nkechi");
  await page.getByLabel("Category").selectOption({ label: "Food and market" });
  await page.getByLabel("Note (you can leave it empty)").fill("Tomatoes");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-out")).toHaveText("₦2,500.00");
  await expect(page.getByTestId("book-records")).toContainText("Mama Nkechi · Tomatoes");

  await page.getByRole("link", { name: "Money in" }).click();
  await page.getByLabel("Amount (NGN)").fill("50000");
  await page.getByLabel("Category").selectOption({ label: "Income" });
  await page.getByLabel("Note (you can leave it empty)").fill("December pay");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-in")).toHaveText("₦50,000.00");
  await expect(page.getByTestId("total-difference")).toHaveText("₦47,500.00");

  // Lending, then part paid back.
  await page.getByRole("link", { name: "I lent" }).click();
  await page.getByLabel("Amount (NGN)").fill("10000");
  await page.getByLabel("Who").fill("Uche");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-owed-to-you")).toHaveText("₦10,000.00");
  await page.getByRole("link", { name: "Paid back" }).click();
  await expect(page.getByLabel("What is being paid back?")).toContainText("Uche owes you ₦10,000.00");
  await page.getByLabel("Amount (NGN)").fill("4000");
  await page.getByRole("button", { name: "Save record" }).click();
  await expect(page.getByTestId("total-owed-to-you")).toHaveText("₦6,000.00");

  // Correct the tomatoes: the old record stays, marked, and the totals use the new one.
  await page.getByTestId("book-records").getByRole("link", { name: /Tomatoes/ }).click();
  await page.getByRole("link", { name: "Correct this" }).click();
  await expect(page.getByLabel("Amount (NGN)")).toHaveValue("2,500");
  await page.getByLabel("Amount (NGN)").fill("2000");
  await page.getByLabel("Why are you correcting it? (you can leave it empty)").fill("Price was ₦2,000");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Corrected: was ₦2,500.00")).toBeVisible();
  await page.getByRole("link", { name: "See the old record" }).click();
  await expect(page.getByText("Reason: Price was ₦2,000")).toBeVisible();
  await expect(page.getByRole("link", { name: "Correct this" })).toHaveCount(0);
  await page.getByRole("link", { name: "Okafor household" }).click();
  await expect(page.getByTestId("total-out")).toHaveText("₦2,000.00");

  // Move the pay to the side business: it counts there, not here.
  await page.getByTestId("book-records").getByRole("link", { name: /December pay/ }).click();
  await page.getByRole("button", { name: "Move to another book" }).click();
  await page.getByLabel("Book to move it to").selectOption({ label: "Side business" });
  await page.getByRole("button", { name: "Move it" }).click();
  await expect(page.getByText("Moved to Side business").first()).toBeVisible();
  await page.getByRole("link", { name: "Okafor household" }).click();
  await expect(page.getByTestId("total-in")).toHaveText("₦0.00");

  // Remove the corrected tomatoes record.
  await page.getByTestId("book-records").getByRole("link", { name: /Tomatoes.*₦2,000\.00/ }).click();
  await page.getByRole("button", { name: "Remove this record" }).click();
  await page.getByRole("button", { name: "Yes, remove it" }).click();
  await expect(page.getByText("Removed").first()).toBeVisible();
  await page.getByRole("link", { name: "Okafor household" }).click();
  await expect(page.getByTestId("total-out")).toHaveText("₦0.00");

  // Search finds both of Uche's records.
  await page.getByLabel("Search records").fill("uche");
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByTestId("book-records").getByRole("listitem")).toHaveCount(2);
});
