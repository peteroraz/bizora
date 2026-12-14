import { expect, test } from "@playwright/test";

// ADR-092: a customer sends an order from the storefront with their name and phone; it is saved as W-1001 and goes to
// WhatsApp with its number. After agreeing in the chat, staff make the sale from the order: cashier, then store.

const password = "LocalOnly!Passw0rd";

test("a storefront order with a number becomes a sale, goes to the cashier and the store, and shows in the report", async ({ page, request, browser }) => {
  test.setTimeout(120_000);
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `order.${suffix}@bizora.test`;
  const handle = `order-${suffix}`;
  const token = (await (await request.post("/api/v1/auth/register", { data: { acceptTerms: true, email, password, displayName: "Ada Owner", organizationName: "Ada Provisions", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" } })).json()).data.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ada Provisions", branchName: "Main" } });
  await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } });
  const rice = (await (await request.post("/api/v1/products", { headers, data: { name: "Rice 50kg", baseUnit: "bag", priceMinor: "7500000", openingQuantity: "20", openingCostMinor: "120000000" } })).json()).data.product.id as string;
  expect((await request.post("/api/v1/online/listings", { headers, data: { productId: rice } })).ok()).toBeTruthy();
  expect((await request.put("/api/v1/online/settings", { headers, data: { published: true, whatsappE164: "+2348031234567" } })).ok()).toBeTruthy();
  const me = (await (await request.get("/api/v1/auth/me", { headers })).json()).data.tenant as { businessId: string };
  expect((await request.patch(`/api/v1/businesses/${me.businessId}`, { headers, data: { salesFlow: "desk" } })).ok()).toBeTruthy();

  // The customer adds two bags and sends the list with their name and phone.
  const visitor = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await visitor.route("https://wa.me/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>WhatsApp</p>" }));
  await visitor.goto(`/${handle}/shop?via=instagram`);
  await visitor.getByRole("button", { name: "Add Rice 50kg to my list" }).click();
  await visitor.getByRole("button", { name: "One more Rice 50kg" }).first().click();
  await visitor.getByRole("button", { name: "Send my list" }).click();
  await visitor.getByLabel("Your name").fill("Emeka Obi");
  await visitor.getByLabel("Your phone number").fill("0803 555 0101");
  await visitor.getByLabel(/I agree that Ada Provisions may contact me/).check();
  await visitor.waitForTimeout(2600);
  const whatsapp = visitor.waitForRequest((request) => request.url().startsWith("https://wa.me/2348031234567"));
  await visitor.getByTestId("order-list-send").click();
  const message = decodeURIComponent((await whatsapp).url().split("?text=")[1] ?? "");
  expect(message).toContain("Hello Ada Provisions, I would like to order:");
  expect(message).toContain("Order W-1001");
  expect(message).toContain("2 × Rice 50kg (₦75,000 each)");
  await visitor.close();

  // The owner is told, finds the order and makes the sale from it.
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto("/app/notifications");
  await page.getByRole("link", { name: /New order from your Bukzora Online page: W-1001, Emeka Obi: 2 Rice 50kg/ }).click();
  await expect(page).toHaveURL(/\/app\/enquiries\?tab=orders$/);
  const order = page.getByTestId("online-order");
  await expect(order).toContainText("W-1001 · Emeka Obi");
  await expect(order).toContainText("2 × Rice 50kg");
  await expect(order).toContainText("Total shown to the customer: ₦150,000.00");
  await expect(order).toContainText("Came from Instagram");
  await expect(order.getByRole("link", { name: "Reply on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348035550101\?text=Hello%20Emeka%20Obi%2C%20thank%20you%20for%20your%20order%20W-1001/);
  await order.getByTestId("make-sale").click();

  // The quick sale opens with the order: they agreed one bag less and a lower price in the chat.
  await expect(page).toHaveURL(/\/app\/sales\/new\?held=/);
  await expect(page.getByLabel("How many")).toHaveValue("2");
  await page.getByLabel("How many").fill("1");
  await expect(page.getByText("Finishing the sale held for W-1001 Emeka Obi.")).toBeVisible();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Bukzora Online order W-1001");
  await page.getByRole("button", { name: "Transfer" }).click();
  await page.getByRole("button", { name: "Send to cashier" }).click();
  await expect(page.getByRole("heading", { name: "INV-000001" })).toBeVisible();
  await expect(page.getByText("Emeka Obi").first()).toBeVisible();
  const saleId = page.url().split("/").pop() as string;

  // The order is sold; the cashier takes the transfer and the store gives out the goods.
  await page.goto("/app/enquiries?tab=orders");
  await page.getByRole("button", { name: "Sold" }).click();
  await expect(page.getByTestId("online-order")).toContainText("Sold as INV-000001 by Ada Owner");
  expect((await request.post(`/api/v1/sales/${saleId}/collect`, { headers: { ...headers, "idempotency-key": `${suffix}-c` }, data: { payments: [{ method: "transfer", amountMinor: "7500000" }] } })).ok()).toBeTruthy();
  expect((await request.post(`/api/v1/sales/${saleId}/release`, { headers: { ...headers, "idempotency-key": `${suffix}-r` }, data: {} })).ok()).toBeTruthy();
  expect((await (await request.get(`/api/v1/products/${rice}`, { headers })).json()).data.product.stock.quantity).toBe("19000");

  await page.goto("/app/sales/report");
  await expect(page.getByTestId("report-online")).toHaveText("From Bukzora Online orders: 1 sale, ₦75,000.00.");
});
