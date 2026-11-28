import { expect, test } from "@playwright/test";

// ADR-075: estimated profit appears only once the day's figures are complete. The owner confirms the day's
// expenses with one tap on Home, or after counting the cash.

const password = "LocalOnly!Passw0rd";
test.use({ viewport: { width: 360, height: 780 } });

test("the owner confirms today's expenses after counting the cash, and Home shows estimated profit", async ({ page, request }) => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `ready.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Bisi Owner", organizationName: `Bisi Provisions ${suffix}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const headers = { authorization: `Bearer ${(await registered.json()).data.accessToken}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Bisi Provisions", branchName: "Main" } })).ok()).toBeTruthy();
  // One bag sold for ₦5,000; it cost ₦3,000.
  const product = await request.post("/api/v1/products", { headers, data: { name: "Rice 5kg", baseUnit: "piece", priceMinor: "500000", openingQuantity: "10", openingCostMinor: "3000000" } });
  await request.post("/api/v1/sales", { headers, data: { lines: [{ productId: (await product.json()).data.product.id, quantity: "1", unit: "piece" }], payments: [{ method: "cash", amountMinor: "500000" }] } });

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Every cost is known, but today's expenses are not confirmed: no profit figure yet.
  const notReady = page.getByTestId("home-profit-not-ready");
  await expect(notReady).toContainText("Profit not ready");
  await expect(notReady).toContainText("are not confirmed.");
  await expect(page.getByTestId("home-profit")).toHaveCount(0);

  // The end-of-day count asks about expenses.
  await page.goto("/app/money/cash/count");
  await page.getByLabel("Cash counted").pressSequentially("5000");
  await page.getByRole("button", { name: "Save" }).click();
  const prompt = page.getByTestId("count-expenses-prompt");
  await expect(prompt).toContainText("Did this shop spend money on anything else today?");
  await prompt.getByRole("button", { name: "No expenses that day" }).click();
  await expect(prompt).toHaveText("Today's expenses are confirmed.");

  await page.goto("/app");
  await expect(page.getByText("Estimated profit today", { exact: true })).toBeVisible();
  await expect(page.getByTestId("home-profit")).toContainText("₦2,000.00");
});
