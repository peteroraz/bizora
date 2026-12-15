import { expect, request as apiRequest, test, type Page } from "@playwright/test";

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff sign in with Google, find a business and help it, and every step is logged", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Lagoon Fabrics ${stamp}`;
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@lagoon.test`, password, displayName: "Bola Owner", organizationName: shopName, countryCode: "GH", baseCurrencyCode: "GHS", timezone: "Africa/Accra", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken, tenant } = (await registered.json()).data as { accessToken: string; tenant: { businessId: string; branchId: string } };
  const bearer = { authorization: `Bearer ${accessToken}` };
  expect((await api.post("/api/v1/invitations", { headers: bearer, data: { email: `kofi-${stamp}@lagoon.test`, role: "CASHIER", businessId: tenant.businessId, branchId: tenant.branchId } })).status()).toBe(201);
  expect((await api.post("/api/v1/shop-devices", { headers: bearer, data: { name: "Front counter tablet" } })).status()).toBe(201);
  expect((await api.post("/api/v1/customers", { headers: bearer, data: { name: "Akosua Mensah", phone: "0241234567" } })).status()).toBe(201);

  // The portal is never indexed and runs only its own scripts.
  const first = await page.goto("/");
  expect(first?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(first?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect(page.getByText("E2e — test data, not real shops")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bukzora staff only" })).toBeVisible();

  // Someone not on the staff list is turned away.
  await signInWithGoogle(page, `stranger-${stamp}@gmail.test`);
  await expect(page.getByText("That Google account is not on the staff list.")).toBeVisible();

  await signInWithGoogle(page, "lead@bizora.test");
  await expect(page.getByRole("heading", { name: "Find a business or a person" })).toBeVisible();
  await expect(page.getByText("Signed in as lead@bizora.test")).toBeVisible();

  await page.getByRole("searchbox").or(page.getByPlaceholder(/^Business name, link name, owner email/)).fill(`owner-${stamp}@lagoon`);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: shopName }).click();
  await expect(page.getByRole("heading", { name: shopName })).toBeVisible();
  await expect(page.getByText("Sales, money and customers stay private.")).toBeVisible();
  await expect(page.getByRole("cell", { name: `kofi-${stamp}@lagoon.test` })).toBeVisible();

  // Resend the invitation: a reason is needed, and it shows in the business's support history.
  await page.getByRole("button", { name: "Send again" }).click();
  const resend = page.getByRole("dialog", { name: "Send the invitation again" });
  await expect(resend.getByRole("button", { name: "Confirm" })).toBeDisabled();
  await resend.getByLabel("Why are you doing this?").fill("Kofi lost the first email");
  await resend.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Invitation sent again")).toBeVisible();

  await page.getByRole("button", { name: "Stop phone" }).click();
  const stop = page.getByRole("dialog", { name: "Stop this shop phone" });
  await stop.getByLabel("Why are you doing this?").fill("Owner called: tablet stolen");
  await stop.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Phone stopped")).toBeVisible();
  await expect(page.getByRole("row", { name: /Front counter tablet/ }).getByText("Stopped")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Owner called: tablet stolen" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Kofi lost the first email" })).toBeVisible();
  await expect(page.getByTestId("business-usage")).toContainText("1 customer");

  // The timeline (ADR-086): the business's own story and Bukzora's actions, newest first.
  const timeline = page.getByTestId("timeline");
  await expect(timeline).toContainText("Signed up");
  await expect(timeline).toContainText("Bukzora: ");

  // Limits for this business only.
  await page.getByRole("button", { name: "Change limits" }).click();
  const limits = page.getByRole("dialog", { name: "Change limits" });
  await limits.getByLabel("Shop phones").fill("1");
  await limits.getByLabel("Why are you doing this?").fill("Trial shop, one tablet");
  await limits.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Limits saved")).toBeVisible();
  await expect(page.getByTestId("limit-max_devices")).toContainText("1");

  // The support view: read-only, an hour, with a reason; customers' phones are partly hidden.
  await page.getByRole("button", { name: "Open support view" }).click();
  const open = page.getByRole("dialog", { name: "Open the support view" });
  await open.getByLabel("Why are you doing this?").fill("Owner asked why a sale is missing");
  await open.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(new RegExp("/records$"));
  await expect(page.getByTestId("support-view-status")).toContainText("Reason: Owner asked why a sale is missing");
  await page.getByRole("tab", { name: "Customers" }).click();
  await expect(page.getByTestId("records-customers")).toContainText("Akosua Mensah");
  await expect(page.getByTestId("records-customers")).not.toContainText("1234567");
  await page.getByRole("tab", { name: "Cash and profit" }).click();
  await expect(page.getByTestId("records-money")).toContainText("Profit in the books for the day");
  await page.getByRole("button", { name: "Close support view" }).click();
  await expect(page.getByText("The support view is closed.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the business" }).click();

  // Switches for this business only (ADR-045): voice off, with a reason the owner can see; gateways cannot be switched on.
  const voice = page.getByTestId("feature-offline_voice");
  await expect(voice).toContainText("On");
  await expect(page.getByTestId("feature-payment_gateways")).toContainText("Not available");
  await expect(page.getByTestId("feature-payment_gateways").getByRole("button")).toHaveCount(0);
  await voice.getByRole("button", { name: "Switch off" }).click();
  const off = page.getByRole("dialog", { name: /Switch off: Say a sale/ });
  await off.getByLabel("Why are you doing this?").fill("Pilot: typing only for now");
  await off.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Switched off")).toBeVisible();
  await expect(voice).toContainText("Off");
  await expect(voice).toContainText("Pilot: typing only for now");
  expect(((await (await api.get("/api/v1/auth/me", { headers: bearer })).json()).data.features as Record<string, boolean>).offline_voice).toBe(false);
  await expect(page.getByTestId("health-summary")).toBeVisible();

  // Pilot measures: counts per business, nothing anyone typed.
  await page.getByRole("link", { name: "Pilot measures" }).click();
  await expect(page.getByTestId("measures-totals")).toBeVisible();
  await expect(page.getByTestId("measures-first-steps")).toContainText("Made a sale");
  // Who to call today: this shop signed up just now, so it is not stuck yet.
  await expect(page.getByTestId("measures-calls")).toContainText("Call today");
  await expect(page.getByTestId("measures-calls").getByRole("link", { name: shopName })).toHaveCount(0);
  await expect(page.getByRole("link", { name: shopName }).first()).toBeVisible();
  await expect(page.getByText("Akosua Mensah")).toHaveCount(0);
  await page.getByRole("link", { name: shopName }).first().click();

  // Super admins keep the staff list.
  await page.getByRole("link", { name: "Staff", exact: true }).click();
  await page.getByLabel("Google email").fill(`helper-${stamp}@bizora.test`);
  await page.getByLabel("Name").fill("Ama Support");
  await page.getByRole("button", { name: "Add to staff" }).click();
  await expect(page.getByText("Added to staff")).toBeVisible();
  await expect(page.getByRole("cell", { name: new RegExp(`helper-${stamp}@bizora.test`) })).toBeVisible();

  await page.getByRole("link", { name: "Staff log" }).click();
  await expect(page.getByRole("link", { name: "Stopped a shop phone" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Owner called: tablet stolen" }).first()).toBeVisible();

  // Needs attention (ADR-086) opens for anyone who can find businesses.
  await page.getByRole("link", { name: "Needs attention" }).click();
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Bukzora staff only" })).toBeVisible();
  await api.dispose();
});

test("the portal's API refuses requests from other sites", async () => {
  const api = await apiRequest.newContext({ baseURL: "http://localhost:3002" });
  const foreign = await api.get("/api/admin/v1/businesses", { headers: { origin: "http://localhost:3000" } });
  expect(foreign.status()).toBe(403);
  const signedOut = await api.get("/api/admin/v1/businesses");
  expect(signedOut.status()).toBe(401);
  await api.dispose();
});
