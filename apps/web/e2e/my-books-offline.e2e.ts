import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

// My Books records with no network (ADR-115): a record made offline waits on the phone, goes when the network is
// back, and one the book refuses stays on the phone with the reason until the person removes it.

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

test("Ada records money with no network; it is sent when the network is back, and a refused one is shown, not lost", async ({ page, context }) => {
  test.setTimeout(150_000);
  const email = `ada-${Date.now()}@offline-books.test`;
  const registered = await page.request.post("/api/v1/auth/register", {
    data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
    const made = await page.request.post("/api/v1/books", { data: { name: "Okafor household", type: "household_budget", currency: "NGN" } });
    expect(made.status()).toBe(201);
    const book = (await made.json()).data.book.id as string;

    // Online first: the home, the book and the record form are opened once, so the phone saves them.
    await page.goto("/me");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.goto(`/me/spaces/${book}`);
    await expect(page.getByText("No records yet.")).toBeVisible();
    await savedScreen(page, `/me/spaces/${book}`);
    await page.getByRole("link", { name: "Money out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Money out" })).toBeVisible();
    await savedScreen(page, `/me/spaces/${book}/records/new`);
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(page.getByTestId("total-out")).toHaveText("₦0.00");

    // The network drops. The record is kept on the phone.
    await context.setOffline(true);
    await page.getByRole("link", { name: "Money out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Money out" })).toBeVisible();
    await page.getByLabel("Amount (NGN)").fill("3,500");
    await page.getByLabel("To whom (you can leave it empty)").fill("Mama Nkechi");
    await page.getByLabel("Note (you can leave it empty)").fill("Pepper");
    await page.getByRole("button", { name: "Save record" }).click();
    const waiting = page.getByTestId("book-waiting");
    await expect(waiting).toContainText("Mama Nkechi · Pepper");
    await expect(waiting).toContainText("Waiting to send");
    await expect(page.getByText("1 record is saved on this phone and will be sent when the network is back.")).toBeVisible();
    await expect(page.getByTestId("saved-copy")).toBeVisible();
    await expect(page.getByTestId("total-out")).toHaveText("₦0.00");

    // The network is back: the record goes to the book, once.
    await context.setOffline(false);
    await expect(page.getByTestId("book-waiting")).toHaveCount(0, { timeout: 45_000 });
    await expect(page.getByTestId("total-out")).toHaveText("₦3,500.00");
    await expect(page.getByTestId("book-records")).toContainText("Mama Nkechi · Pepper");
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM book_entries WHERE space_id = ${book}`;
    expect(n).toBe(1);

    // Another record with no network, but the book is archived before it arrives: it is refused and stays, with why.
    await context.setOffline(true);
    await page.getByRole("link", { name: "Money out", exact: true }).click();
    await page.getByLabel("Amount (NGN)").fill("1200");
    await page.getByLabel("Note (you can leave it empty)").fill("Bread");
    await page.getByRole("button", { name: "Save record" }).click();
    await expect(page.getByTestId("book-waiting")).toContainText("Bread");
    await sql`UPDATE spaces SET status = 'archived' WHERE id = ${book}`;
    await context.setOffline(false);
    await expect(page.getByTestId("book-waiting")).toContainText("The book didn't take this record: This book is archived.", { timeout: 45_000 });
    await page.goto("/me");
    await expect(page.getByText("1 record was not taken by the book.")).toBeVisible();
    await page.goto(`/me/spaces/${book}`);
    await page.getByRole("button", { name: "Remove from this phone" }).click();
    await page.getByRole("button", { name: "Yes, remove it" }).click();
    await expect(page.getByTestId("book-waiting")).toHaveCount(0);
  } finally {
    await sql.end();
  }
});
