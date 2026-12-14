import { expect, test } from "@playwright/test";

const password = "LocalOnly!Passw0rd";

test("ADR-081: a shop poster with a QR code, and receipts that lead back to the storefront", async ({ page, request, browser }) => {
  test.setTimeout(90_000);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const handle = `qr-${suffix}`;
  const email = `poster.${suffix}@bizora.test`;
  const token = (await (await request.post("/api/v1/auth/register", { data: { acceptTerms: true, email, password, displayName: "Ada Owner", organizationName: "Ada Provisions", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" } })).json()).data.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ada Provisions", branchName: "Main" } });
  await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } });
  const rice = (await (await request.post("/api/v1/products", { headers, data: { name: "Rice 50kg", baseUnit: "bag", priceMinor: "7500000", openingQuantity: "20", openingCostMinor: "120000000" } })).json()).data.product.id as string;
  await request.post("/api/v1/online/listings", { headers, data: { productId: rice } });
  const sale = (await (await request.post("/api/v1/sales", { headers, data: { lines: [{ productId: rice, quantity: "1", unit: "bag" }], payments: [{ method: "cash", amountMinor: "7500000" }] } })).json()).data.sale;

  // Offline: the receipt has no storefront link, and there is no poster.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(sale.receiptPath);
  await expect(visitor.getByTestId("receipt-storefront")).toHaveCount(0);
  expect((await visitor.request.get(`/${handle}/poster`)).status()).toBe(404);

  expect((await request.put("/api/v1/online/settings", { headers, data: { published: true, whatsappE164: "+2348031234567", hoursText: "Mon to Sat, 8am to 7pm" } })).ok()).toBeTruthy();

  // The owner finds the poster on the Bukzora Online screen.
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/online");
  await expect(page.getByRole("link", { name: "Print my shop poster" })).toHaveAttribute("href", `/${handle}/poster`);

  await visitor.goto(`/${handle}/poster`);
  const poster = visitor.getByTestId("storefront-poster");
  await expect(poster.getByRole("heading", { name: "Ada Provisions" })).toBeVisible();
  await expect(poster).toContainText("Scan to see our goods and services");
  await expect(poster).toContainText(`/${handle}`);
  await expect(poster).toContainText("Order on WhatsApp: 0803 123 4567");
  await expect(poster.getByRole("img", { name: "QR code that opens the storefront of Ada Provisions" }).locator("svg")).toBeVisible();
  await expect(visitor.getByRole("button", { name: "Print poster" })).toBeVisible();
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  // The receipt now leads back to the storefront.
  await visitor.goto(sale.receiptPath);
  const back = visitor.getByTestId("receipt-storefront");
  await expect(back).toHaveText("See more from Ada Provisions");
  await expect(back).toHaveAttribute("href", `/${handle}?via=receipt`);
});
