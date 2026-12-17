import { expect, test } from "@playwright/test";
import postgres from "postgres";

// My Books, part 1 (ADR-113): sign up from a My Books link, wait to be switched on, then start a book and set it up.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Ada signs up for My Books, starts a household book, sets it up, archives and deletes one", async ({ page }) => {
  const email = `ada-${Date.now()}@mybooks.test`;
  const password = "LocalOnly!Passw0rd";
  await page.goto("/register?start=books");
  await expect(page.getByRole("heading", { name: "Start My Books" })).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveCount(0);
  await page.getByLabel("Your name").fill("Ada Okafor");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("checkbox", { name: /I agree to the Terms of use/ }).check();
  await page.getByRole("button", { name: "Create my account" }).click();

  // Not switched on yet: she is told so, and is not offered a book.
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("heading", { name: "My Books isn't switched on for you yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a book" })).toHaveCount(0);

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }

  // Signing in again lands her on My Books, not business setup.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("heading", { name: "No books yet" })).toBeVisible();
  await expect(page.getByText("Nothing new.")).toBeVisible();

  await page.getByRole("link", { name: "Start a book" }).first().click();
  await page.getByLabel("Name of the book").fill("Okafor household");
  await page.getByLabel("What is it for?").selectOption("household_budget");
  await page.getByRole("button", { name: "Start the book" }).click();

  await expect(page.getByRole("heading", { name: "Okafor household" })).toBeVisible();
  await expect(page.getByText("Household budget · NGN · You: Owner")).toBeVisible();
  await expect(page.getByText("No records yet.")).toBeVisible();
  await page.getByRole("link", { name: "Categories, people and book details" }).click();
  const categories = page.getByTestId("book-categories");
  await expect(categories).toContainText("Food and market");
  await expect(categories).toContainText("Electricity");

  await page.getByLabel("Category name").fill("Generator fuel");
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(categories).toContainText("Generator fuel");
  await page.getByRole("button", { name: "Hide: Generator fuel" }).click();
  await expect(page.getByRole("button", { name: "Show: Generator fuel" })).toBeVisible();

  await page.getByLabel("Their name").fill("Emeka Hardware");
  await page.getByLabel("Phone (you can leave it empty)").fill("0803 111 2222");
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByTestId("book-people")).toContainText("Emeka Hardware");
  await expect(page.getByTestId("book-people")).toContainText("08031112222");

  await page.getByLabel("Name", { exact: true }).fill("Home budget");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Home budget" })).toBeVisible();

  // An empty second book can be deleted; the first is archived and comes back.
  await page.getByRole("link", { name: "My books" }).first().click();
  await expect(page.getByTestId("my-books")).toContainText("Home budget");
  await expect(page.getByText("1 of 5 books on your plan")).toBeVisible();
  await page.getByRole("link", { name: "Start a book" }).click();
  await page.getByLabel("Name of the book").fill("Lagos trip");
  await page.getByLabel("What is it for?").selectOption("travel");
  await page.getByRole("button", { name: "Start the book" }).click();
  await expect(page.getByRole("heading", { name: "Lagos trip" })).toBeVisible();
  await page.getByRole("link", { name: "Categories, people and book details" }).click();
  await page.getByRole("button", { name: "Delete book" }).click();
  await page.getByRole("button", { name: "Yes, delete it" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByTestId("my-books")).not.toContainText("Lagos trip");

  await page.getByTestId("my-books").getByRole("link", { name: /Home budget/ }).click();
  await page.getByRole("link", { name: "Categories, people and book details" }).click();
  await page.getByRole("button", { name: "Archive book" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("heading", { name: "No books yet" })).toBeVisible();
  await page.getByRole("link", { name: "Archived books" }).click();
  await page.getByTestId("my-books").getByRole("link", { name: /Home budget/ }).click();
  await expect(page.getByText("This book is archived.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Money in" })).toHaveCount(0);
  await page.getByRole("link", { name: "Categories, people and book details" }).click();
  await expect(page.getByRole("button", { name: "Add person" })).toHaveCount(0);
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect(page.getByText("This book is archived.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add person" })).toBeVisible();
});
