import { expect, test } from "@playwright/test";

const password = "LocalOnly!Passw0rd";

test.use({ viewport: { width: 390, height: 844 } });

test("ADR-080: a customer asks about an item; the owner gets it, replies on WhatsApp, saves them and marks it handled", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const handle = `ask-${suffix}`;
  const email = `enquiry.${suffix}@bizora.test`;
  const token = (await (await request.post("/api/v1/auth/register", { data: { acceptTerms: true, email, password, displayName: "Ada Owner", organizationName: "Ada Provisions", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" } })).json()).data.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ada Provisions", branchName: "Main" } });
  await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } });
  const rice = (await (await request.post("/api/v1/products", { headers, data: { name: "Rice 50kg", baseUnit: "bag", priceMinor: "7500000", openingQuantity: "20", openingCostMinor: "120000000" } })).json()).data.product.id as string;
  expect((await request.post("/api/v1/online/listings", { headers, data: { productId: rice } })).ok()).toBeTruthy();
  expect((await request.put("/api/v1/online/settings", { headers, data: { published: true, whatsappE164: "+2348031234567" } })).ok()).toBeTruthy();

  // The customer, from a link shared on Instagram.
  const visitor = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await visitor.goto(`/${handle}/p/rice-50kg?via=instagram`);
  await visitor.getByRole("button", { name: "Request details" }).click();
  const form = visitor.getByTestId("enquiry-form");
  await expect(visitor.getByRole("dialog")).toContainText("Ask about Rice 50kg");
  await form.getByLabel("Your name").fill("Bola Ade");
  await form.getByLabel("Your phone number").fill("12345");
  await form.getByLabel("Where are you? (optional)").fill("Yaba");
  await form.getByLabel("Your message (optional)").fill("Do you deliver to Yaba?");
  await form.getByRole("checkbox").check();
  // People take a moment to fill in a form; robots do not.
  await visitor.waitForTimeout(2600);
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(form).toContainText("Check your phone number. From another country? Start with + and its country code.");
  await form.getByLabel("Your phone number").fill("0803 555 0101");
  await form.getByRole("button", { name: "Send message" }).click();
  await expect(visitor.getByTestId("enquiry-sent")).toContainText("Sent. Ada Provisions will contact you soon.");

  // The owner: an alert, and Enquiries in the menu.
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/notifications");
  await expect(page.getByText("New enquiry from your storefront: Bola Ade: Rice 50kg.")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("link", { name: "Orders and enquiries" }).click();
  await expect(page).toHaveURL(/\/app\/enquiries$/);
  // Orders open first (ADR-092); enquiries are the second tab.
  await page.getByRole("tab", { name: "Enquiries" }).click();
  const enquiry = page.getByTestId("enquiry");
  await expect(enquiry).toHaveCount(1);
  await expect(enquiry).toContainText("Bola Ade");
  await expect(enquiry).toContainText("About Rice 50kg");
  await expect(enquiry).toContainText("Do you deliver to Yaba?");
  await expect(enquiry).toContainText("From Yaba");
  await expect(enquiry).toContainText("Came from Instagram");
  await expect(enquiry.getByRole("link", { name: "Reply on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348035550101\?text=Hello%20Bola%20Ade%2C%20thank%20you%20for%20asking%20about%20Rice%2050kg/);

  await enquiry.getByRole("button", { name: "Save as customer" }).click();
  await expect(page.getByText("Bola Ade saved as a customer.")).toBeVisible();
  await expect(enquiry).toContainText("Saved as a customer");
  await enquiry.getByRole("button", { name: "Mark handled" }).click();
  await expect(page.getByTestId("enquiry")).toHaveCount(0);
  await page.getByRole("button", { name: "Handled" }).click();
  await expect(page.getByTestId("enquiry")).toContainText("Handled by Ada Owner");
});
