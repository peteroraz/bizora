import { randomUUID } from "node:crypto";
import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// ADR-124: staff see how people in the My Books pilot are using it, and who to call.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff see a My Books pilot person's records on Pilot measures", async ({ page }) => {
  const stamp = Date.now();
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `ngozi-${stamp}@measures.test`, password, displayName: `Ngozi Measures ${stamp}`, intent: "my_books" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken, user } = (await registered.json()).data as { accessToken: string; user: { id: string } };
  const headers = { authorization: `Bearer ${accessToken}` };

  await signInWithGoogle(page, "lead@bizora.test");
  await page.goto(`/people/${user.id}`);
  await page.getByTestId("person-spaces").getByTestId("toggle-my_books").click();
  const switchOn = page.getByRole("dialog", { name: "Switch on My Books" });
  await switchOn.getByLabel("Why are you doing this?").fill("My Books pilot");
  await switchOn.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("person-spaces").getByTestId("feature-my_books")).toHaveText("On");

  const book = (await (await api.post("/api/v1/books", { headers, data: { name: "Private household name", type: "household_budget", currency: "NGN" } })).json()).data.book.id as string;
  for (const amountMinor of ["2500000", "700000"]) {
    const added = await api.post(`/api/v1/books/${book}/entries`, { headers, data: { id: randomUUID(), kind: "out", amountMinor, occurredAt: new Date().toISOString(), note: "Private note" } });
    expect(added.status()).toBe(201);
  }

  await page.getByRole("link", { name: "Pilot measures" }).click();
  await page.getByRole("navigation", { name: "Measures for" }).getByRole("link", { name: "My Books" }).click();
  await expect(page).toHaveURL(/\/measures\/my-books$/);
  const row = page.getByTestId(`book-person-${user.id}`);
  await expect(row).toContainText(`Ngozi Measures ${stamp}`);
  await expect(row.getByRole("cell").nth(2)).toHaveText("2");
  await expect(row).toContainText("1 of 4");
  await expect(page.getByTestId("book-target-receipts")).toContainText("receipts saved after reading");
  // Nothing anyone typed reaches the portal.
  await expect(page.getByText("Private household name")).toHaveCount(0);
  await expect(page.getByText("Private note")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("my-books-measures.png"), fullPage: true });

  await page.getByRole("navigation", { name: "Measures for" }).getByRole("link", { name: "Businesses" }).click();
  await expect(page.getByTestId("measures-totals")).toBeVisible();
});
