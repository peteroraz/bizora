import { expect, test } from "@playwright/test";
import postgres from "postgres";

// ADR-142: the owner sets the account customers pay into. A customer tapping WhatsApp on the shop sees it first, and
// their message carries the link to the shop's payment page. A change waits 24 hours before customers see it.

const password = "LocalOnly!Passw0rd";
const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("a customer sees the shop's real account before WhatsApp opens, and a change waits a day", async ({ page, request, browser }) => {
  test.setTimeout(150_000);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const handle = `vigo-${suffix}`;
  const email = `pay.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Vigo Owner", organizationName: "VIGOTECH", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const token = (await registered.json()).data.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "VIGOTECH", branchName: "Main" } })).ok()).toBeTruthy();
  expect((await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } })).ok()).toBeTruthy();
  await request.post("/api/v1/products", { headers, data: { name: "Phone charger", baseUnit: "piece", priceMinor: "500000", openingQuantity: "20", openingCostMinor: "6000000" } });
  expect((await request.post("/api/v1/online/listings/add-all", { headers, data: {} })).ok()).toBeTruthy();
  expect((await request.put("/api/v1/online/settings", { headers, data: { published: true, whatsappE164: "+2348031234567" } })).ok()).toBeTruthy();

  // The owner sets the account on Bukzora Online.
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/online");
  const card = page.getByTestId("payment-account");
  await expect(card.getByTestId("payment-account-none")).toBeVisible();
  await card.getByRole("button", { name: "Set payment details" }).click();
  await card.getByLabel("Bank").fill("GTBank");
  await card.getByLabel("Account name").fill("VIGOTECH LTD");
  await card.getByLabel("Account number").fill("0123 456 789");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. Customers see it now.")).toBeVisible();
  await expect(card.getByTestId("payment-account-current")).toContainText("0123456789");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // A customer on the shop taps WhatsApp: the account shows first, and the message carries the payment page.
  const customer = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const shopper = await customer.newPage();
  await shopper.goto(`/${handle}/shop`);
  await shopper.getByRole("link", { name: "Order on WhatsApp" }).click();
  const gate = shopper.getByTestId("pay-gate");
  await expect(gate).toBeVisible();
  await expect(gate.getByTestId("pay-gate-account")).toContainText("GTBank");
  await expect(gate.getByTestId("pay-gate-account")).toContainText("VIGOTECH LTD");
  await expect(gate.getByTestId("pay-gate-account")).toContainText("0123456789");
  await expect(gate).toContainText("If anyone on WhatsApp asks you to pay into another account, don't pay.");
  const href = (await gate.getByTestId("pay-gate-continue").getAttribute("href"))!;
  expect(href).toMatch(/^https:\/\/wa\.me\/2348031234567\?/);
  expect(new URL(href).searchParams.get("text")).toContain(`Payment details: `);
  expect(new URL(href).searchParams.get("text")).toContain(`/${handle}/pay`);
  await gate.getByRole("button", { name: "Not now" }).click();
  await expect(gate).toBeHidden();

  // The payment page the message links to.
  await shopper.goto(`/${handle}/pay`);
  await expect(shopper.getByRole("heading", { name: "How to pay VIGOTECH" })).toBeVisible();
  await expect(shopper.getByTestId("storefront-pay-account")).toContainText("0123456789");

  // The owner changes it: customers keep seeing the old account for 24 hours.
  await card.getByRole("button", { name: "Change payment details" }).click();
  await card.getByLabel("Bank").fill("Opay");
  await card.getByLabel("Account number").fill("9988776655");
  await expect(card.getByText("a new account shows on your shop after 24 hours")).toBeVisible();
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved. It shows on your shop in 24 hours; until then customers see the old account.")).toBeVisible();
  await expect(card.getByTestId("payment-account-pending")).toContainText("9988776655");
  await expect(card.getByTestId("payment-account-current")).toContainText("0123456789");
  const api = await request.get(`/api/v1/public/storefronts/${handle}`);
  expect((await api.json()).data.storefront.paymentAccount.accountNumber).toBe("0123456789");
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const sent = await sql`SELECT subject FROM email_deliveries WHERE to_address = ${email} AND kind = 'payment_account' ORDER BY created_at`;
    expect(sent.map((row) => row.subject)).toEqual(["Payment account set for VIGOTECH", "Payment account changing for VIGOTECH"]);
  } finally {
    await sql.end();
  }

  // Not them: the owner cancels it.
  await card.getByRole("button", { name: "Cancel change" }).click();
  await expect(page.getByText("Change cancelled. Customers keep seeing the account they see now.")).toBeVisible();
  await expect(card.getByTestId("payment-account-pending")).toHaveCount(0);
  await customer.close();
});
