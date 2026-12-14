import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// What people ask Zora (ADR-096): Bukzora staff see the questions Zora could not answer, to write the missing help.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff see what Zora could not answer", async ({ page }) => {
  const stamp = Date.now();
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@zora.test`, password, displayName: "Zee Owner", organizationName: `Zee Stores ${stamp}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken } = (await registered.json()).data as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}` };
  expect((await api.post("/api/v1/zora/questions", { headers, data: { question: `how do I pay my generator man ${stamp}`, articleId: null, confidence: "none" } })).status()).toBe(201);
  expect((await api.post("/api/v1/zora/questions", { headers, data: { question: "where do i record rent", articleId: "money-expenses", confidence: "sure" } })).status()).toBe(201);

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Zora questions" }).click();
  await expect(page.getByRole("heading", { name: "What people ask Zora" })).toBeVisible();
  await expect(page.getByTestId("zora-totals")).toContainText("Questions asked");
  const missed = page.getByTestId("zora-missed");
  await expect(missed).toContainText(`how do I pay my generator man ${stamp}`);
  await expect(missed).toContainText(`Zee Stores ${stamp}`);
  await expect(page.getByTestId("zora-articles")).toContainText("money-expenses");
  await page.getByRole("radio", { name: "Last 7 days" }).click();
  await expect(missed).toContainText(`how do I pay my generator man ${stamp}`);
});
