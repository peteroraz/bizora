import { expect, test } from "@playwright/test";
import postgres from "postgres";

// The pilot question (ADR-129): after two weeks with a book, My Books asks once how it is going.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("after two weeks Ada is asked how My Books is going, answers once, and isn't asked again", async ({ page }) => {
  const email = `ada-${Date.now()}@pilot-question.test`;
  const registered = await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true } });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
    const made = await page.request.post("/api/v1/books", { data: { name: "Okafor household", type: "household_budget", currency: "NGN" } });
    const book = (await made.json()).data.book.id as string;

    // A new book: no question yet.
    await page.goto("/me");
    await expect(page.getByRole("link", { name: /Okafor household/ })).toBeVisible();
    await expect(page.getByTestId("pilot-question")).toHaveCount(0);

    // Two weeks later.
    await sql`UPDATE spaces SET created_at = now() - interval '15 days' WHERE id = ${book}`;
    await page.reload();
    const question = page.getByTestId("pilot-question");
    await expect(question.getByRole("heading", { name: "How is My Books going?" })).toBeVisible();
    await expect(question).toContainText("You've used My Books for 2 weeks.");
    await expect(question.getByRole("button", { name: "Send" })).toBeDisabled();
    await question.getByRole("radio", { name: "Somewhat useful" }).click();
    await question.getByLabel("What would make it better? (you can leave it empty)").fill("Reminders for money I lent");
    await question.getByRole("button", { name: "Send" }).click();
    await expect(question).toContainText("Thank you.");
    const [saved] = await sql`SELECT f.week, f.answer, f.comment FROM pilot_feedback f JOIN users u ON u.id = f.user_id WHERE u.email = ${email}`;
    expect(saved).toEqual({ week: 2, answer: "somewhat", comment: "Reminders for money I lent" });

    await page.reload();
    await expect(page.getByRole("link", { name: /Okafor household/ })).toBeVisible();
    await expect(page.getByTestId("pilot-question")).toHaveCount(0);
  } finally {
    await sql.end();
  }
});
