import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// What Bukzora costs (ADR-093): each business's measured activity, Bukzora staff's view of it, and fixed costs.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff see what each business uses and add a fixed monthly cost", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Ada Phones ${stamp}`;
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@adaphones.test`, password, displayName: "Ada Owner", organizationName: shopName, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken } = (await registered.json()).data as { accessToken: string };
  for (let i = 0; i < 3; i += 1) {
    expect((await api.get("/api/v1/auth/me", { headers: { authorization: `Bearer ${accessToken}` } })).status()).toBe(200);
  }

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Costs" }).click();
  await expect(page.getByRole("heading", { name: "What Bukzora costs" })).toBeVisible();
  await expect(page.getByTestId("cost-totals")).toContainText("Total");
  await expect(page.getByTestId("cost-bars")).toBeVisible();

  // The business's requests were counted for it and are priced.
  const row = page.getByTestId("cost-businesses").getByRole("row").filter({ hasText: shopName });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: shopName }).click();
  await expect(page.getByTestId("business-cost-totals")).toBeVisible();
  await expect(page.getByTestId("cost-activities")).toContainText("Requests");

  // A fixed monthly cost shows in the month it applies to.
  await page.getByRole("link", { name: "Back to costs" }).click();
  await page.getByRole("link", { name: "Prices and fixed costs" }).click();
  await expect(page.getByTestId("google-bill")).toContainText("Not connected");
  await expect(page.getByTestId("cost-rates")).toContainText("AI: tokens sent");
  await page.getByRole("button", { name: "Add a fixed cost" }).click();
  const form = page.getByTestId("fixed-form");
  await form.getByLabel("Name").fill(`GitHub Team ${stamp}`);
  await form.getByLabel("A month (US$)").fill("8");
  await form.getByLabel("Note (optional)").fill("Two seats");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("fixed-list")).toContainText(`GitHub Team ${stamp}`);
  await expect(page.getByTestId("fixed-list")).toContainText("$8.00 a month");

  await page.getByRole("button", { name: "Read Google's bill and storage now" }).click();
  await expect(page.getByText(/^Read 0 lines of Google's bill/)).toBeVisible();

  await page.getByRole("link", { name: "Back to costs" }).click();
  await expect(page.getByTestId("cost-fixed")).toContainText(`GitHub Team ${stamp}`);
});
