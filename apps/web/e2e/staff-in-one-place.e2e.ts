import { expect, test } from "@playwright/test";

// ADR-077: all staff management on the Staff page. The owner invites by WhatsApp for a chosen shop, the person
// joins with their own email, and the owner moves them to another job and all shops.

const password = "LocalOnly!Passw0rd";
test.use({ viewport: { width: 390, height: 844 } });

test("invite by WhatsApp for a shop, join with an email, then change the job and shop", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `owner.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Bisi Owner", organizationName: `Bisi Provisions ${suffix}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const headers = { authorization: `Bearer ${(await registered.json()).data.accessToken}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Bisi Provisions", branchName: "Main" } })).ok()).toBeTruthy();
  const me = (await (await request.get("/api/v1/auth/me", { headers })).json()).data.tenant;
  await request.post("/api/v1/branches", { headers, data: { name: "Market shop", businessId: me.businessId } });

  const ownerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ownerContext.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Settings no longer holds staff: its old link opens the Staff page.
  await page.goto("/app/settings?tab=team");
  await expect(page).toHaveURL(/\/app\/staff$/);

  // Invite by WhatsApp. The shop starts on the first shop; choose the market shop.
  const invite = page.getByTestId("staff-invite");
  await expect(invite.getByLabel("Their shop")).toHaveValue(me.branchId);
  await invite.getByRole("radio", { name: "By WhatsApp" }).click();
  // WhatsApp numbers can be from any country. One written another country's local way is refused, with how to
  // type it; the same number with its country code is read as that country's, + or not.
  const number = invite.getByLabel("Their WhatsApp number");
  await number.fill("07400 123456");
  await number.blur();
  await expect(invite.getByTestId("phone-problem")).toContainText("From another country? Start with + and its country code");
  await number.fill("44 7400 123456");
  await number.blur();
  await expect(invite.getByTestId("phone-problem")).toHaveCount(0);
  await expect(invite.getByText("United Kingdom", { exact: false })).toBeVisible();
  await number.fill("0803 123 4567");
  await invite.getByLabel("Their job").selectOption("CASHIER");
  await invite.getByLabel("Their shop").selectOption({ label: "Market shop" });
  await invite.getByRole("button", { name: "Make WhatsApp invitation" }).click();
  const open = page.getByTestId("invite-whatsapp-open");
  await expect(open).toBeVisible();
  const href = (await open.getAttribute("href")) as string;
  expect(href).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/);
  await expect(page.getByTestId("staff-invitations")).toContainText("WhatsApp +2348031234567 · Cashier · Market shop");

  // The person opens the link from WhatsApp and chooses their sign-in email.
  const text = decodeURIComponent(href.split("?text=")[1] as string);
  const link = new URL(text.slice(text.indexOf("http")));
  const staffContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const staffPage = await staffContext.newPage();
  await staffPage.goto(`/invite${link.search}`);
  await staffPage.getByLabel("Your name").fill("Tunde Bello");
  await staffPage.getByLabel("Your email").fill(`tunde.${suffix}@bizora.test`);
  await staffPage.getByRole("textbox", { name: "Password", exact: true }).fill(password);
  await staffPage.getByRole("textbox", { name: "Confirm password" }).fill(password);
  await staffPage.getByRole("button", { name: "Accept invitation" }).click();
  await expect(staffPage).toHaveURL(/\/app$/);
  await staffContext.close();

  // The owner sees them, then makes them sales staff for all shops.
  await page.reload();
  const tunde = page.getByTestId("staff-person").filter({ hasText: "Tunde Bello" });
  await expect(tunde).toContainText("Cashier · Market shop");
  await tunde.getByRole("button", { name: "Change" }).click();
  await tunde.getByLabel("Role").selectOption("SALES");
  await tunde.getByLabel("Shop").selectOption({ label: "All shops" });
  await tunde.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Tunde Bello has been changed.")).toBeVisible();
  await expect(page.getByTestId("staff-person").filter({ hasText: "Tunde Bello" })).toContainText("Sales staff · All shops");
  await ownerContext.close();
});
