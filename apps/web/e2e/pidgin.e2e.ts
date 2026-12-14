import { expect, test } from "@playwright/test";

const password = "LocalOnly!Passw0rd";
/** Set PIDGIN_SHOTS=<folder> to also save a phone-size picture of each screen for the review sheet. */
const shots = process.env.PIDGIN_SHOTS;

test.use({ viewport: { width: 360, height: 780 } });

test("an owner switches to Pidgin (test); the main screens speak Pidgin and money and dates look the same", async ({ page, request }) => {
  test.setTimeout(180_000);
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `pidgin.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Ada Owner", organizationName: `Ada Stores ${suffix}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const headers = { authorization: `Bearer ${(await registered.json()).data.accessToken}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ada Stores", branchName: "Main" } })).ok()).toBeTruthy();
  const product = await request.post("/api/v1/products", { headers, data: { name: "Rice 5kg", baseUnit: "piece", priceMinor: "500000", openingQuantity: "10", openingCostMinor: "3000000" } });
  const productId = (await product.json()).data.product.id;
  const customer = await request.post("/api/v1/customers", { headers, data: { name: "Bola Buyer", phone: "+2348031234567" } });
  const customerId = (await customer.json()).data.customer.id;
  await request.patch(`/api/v1/customers/${customerId}/credit`, { headers, data: { creditAllowed: true } });
  await request.post("/api/v1/sales", { headers, data: { lines: [{ productId, quantity: "2", unit: "piece" }], payments: [{ method: "cash", amountMinor: "1000000" }] } });

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Only English and Pidgin (test) are offered; Hausa, Igbo and Yoruba wait for their translations.
  await page.goto("/app/settings?tab=appearance");
  const picker = page.getByLabel("Language");
  await expect(picker.locator("option")).toHaveText(["English (Nigeria)", "Pidgin (test)"]);
  // Choosing a language reloads the page: wait for it, so the next step does not cut the reload short.
  const reloaded = page.waitForEvent("load");
  await picker.selectOption("pcm");
  await reloaded;
  await expect(page.getByLabel("Language")).toHaveValue("pcm");

  const screens: { path: string; name: string; says: string; lead?: true }[] = [
    { path: "/app", name: "home", says: "Money from sales today" },
    { path: "/app/sales/new", name: "new-sale", says: "Wetin you sell?" },
    { path: "/app/sales", name: "sales", says: "Total for the day" },
    { path: "/app/stock", name: "stock", says: "Record goods wey come" },
    { path: "/app/customers", name: "customers", says: "Add customer" },
    { path: "/app/debtors", name: "debtors", says: "Nobody dey owe you" },
    { path: "/app/money", name: "money", says: "Cash for the shops" },
    { path: "/app/money/profit", name: "profit", says: "Money from sales" },
    // Second pass (ADR-101): Staff, Settings, Reports, Online, Help.
    { path: "/app/staff", name: "staff", lead: true, says: "Add shop staff wey go sign in with PIN for your shop phone or tablet. Dem no need email." },
    { path: "/app/settings", name: "settings", lead: true, says: "Your business, shops, staff, and how you sign in." },
    { path: "/app/reports", name: "reports", lead: true, says: "How the business dey do, from the same books wey the rest of Bukzora dey use." },
    { path: "/app/online", name: "online", lead: true, says: "Show your items for your own page. Customers go see prices and wetin dey stock, then message you for WhatsApp." },
    { path: "/app/help", name: "help", lead: true, says: "Ask Zora how to do anything for Bukzora. If Zora no fit help, tell Bukzora support wetin no work, or wetin go make Bukzora better for you." },
  ];
  for (const screen of screens) {
    await page.goto(screen.path);
    // A screen's lead line is hidden on small phones, so for those the check is that it is on the page.
    const said = page.getByText(screen.says, { exact: true }).first();
    await (screen.lead ? expect(said).toBeAttached() : expect(said).toBeVisible());
    if (shots) await page.screenshot({ path: `${shots}/${screen.name}.png`, fullPage: true });
  }

  // Money and dates are written the same way as in English: no CLDR Pidgin month names.
  await page.goto("/app");
  await expect(page.getByTestId("home-sales-total")).toHaveText("₦10,000.00");
  await expect(page.locator("main")).not.toContainText(/Disẹ́mba|Jénúári|Fraí/);

  // Words customers see stay English.
  await page.goto("/app/stock");
  await expect(page.getByText("Rice 5kg")).toBeVisible();

  // Back to English.
  await page.goto("/app/settings?tab=appearance");
  const backToEnglish = page.waitForEvent("load");
  await page.getByLabel("Language").selectOption("en-NG");
  await backToEnglish;
  await page.goto("/app");
  await expect(page.getByText("Revenue today", { exact: true })).toBeVisible();
});
