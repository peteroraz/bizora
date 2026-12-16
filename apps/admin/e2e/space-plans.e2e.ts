import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// ADR-108: staff price a group plan by the year and switch My Books on for one person in the pilot.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff price a group plan by the year and switch My Books on for one person", async ({ page }) => {
  const stamp = Date.now();
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `ada-${stamp}@books.test`, password, displayName: `Ada Books ${stamp}`, intent: "my_books" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken, user } = (await registered.json()).data as { accessToken: string; user: { id: string } };
  const mine = async () => (await (await api.get("/api/v1/spaces", { headers: { authorization: `Bearer ${accessToken}` } })).json()).data;
  expect((await mine()).features).toEqual({ my_books: false, cooperatives: false });

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Plans" }).click();
  await expect(page.getByTestId("space-plans-my_books")).toContainText("20 receipt reads and 20 voice records a day");
  await expect(page.getByTestId("space-plan-groups_20")).toContainText("Up to 20 members");
  await page.getByTestId("space-prices-groups_20").click();
  const prices = page.getByRole("dialog", { name: "Price for Group up to 20 members" });
  await prices.getByLabel("Price a year").fill("24,000");
  await prices.getByLabel("Why are you doing this?").fill("Pilot price for small groups");
  await prices.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("space-plan-groups_20")).toContainText("₦24,000.00 a year");

  await page.goto(`/people/${user.id}`);
  const spaces = page.getByTestId("person-spaces");
  await expect(spaces.getByTestId("feature-my_books")).toHaveText("Off");
  await expect(spaces).toContainText("My Books plan: My Books Free");
  await spaces.getByTestId("toggle-my_books").click();
  const switchOn = page.getByRole("dialog", { name: "Switch on My Books" });
  await switchOn.getByLabel("Why are you doing this?").fill("My Books pilot");
  await switchOn.getByRole("button", { name: "Confirm" }).click();
  await expect(spaces.getByTestId("feature-my_books")).toHaveText("On");
  expect((await mine()).features).toEqual({ my_books: true, cooperatives: false });
});
