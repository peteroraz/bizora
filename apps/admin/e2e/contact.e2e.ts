import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// Bukzora support reaches a business: its phone numbers, WhatsApp, and a message in the app (ADR-102).

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("support sees a business's phone, opens WhatsApp, and sends the owners a message in the app", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Kemi Fabrics ${stamp}`;
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@kemi.test`, password, displayName: "Kemi Owner", organizationName: shopName, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const bearer = { authorization: `Bearer ${(await registered.json()).data.accessToken}` };
  const onboarded = await api.patch("/api/v1/onboarding", {
    headers: bearer,
    data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: shopName, branchName: "Balogun", phoneE164: "+2348031234567" },
  });
  expect(onboarded.ok()).toBeTruthy();

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByPlaceholder(/^Business name, link name, owner email/).fill(`owner-${stamp}@kemi`);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: shopName }).click();
  await expect(page.getByRole("heading", { name: shopName })).toBeVisible();

  // One number, given for the business and its shop, with WhatsApp and call links.
  const phones = page.getByTestId("business-phones");
  await expect(phones).toContainText("+234 803 123 4567");
  await expect(phones).toContainText("Shop: Balogun");
  const whatsApp = page.getByRole("link", { name: "Chat with +234 803 123 4567 on WhatsApp" });
  await expect(whatsApp).toHaveAttribute("href", new RegExp(`^https://wa\\.me/2348031234567\\?text=Hello%2C%20this%20is%20Bukzora%20support`));
  await expect(whatsApp).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("link", { name: "Call +234 803 123 4567" })).toHaveAttribute("href", "tel:+2348031234567");

  // A message in the app, previewed as the owner will see it.
  await page.getByRole("button", { name: "Send a message in the app" }).click();
  const dialog = page.getByRole("dialog", { name: "Send a message in the app" });
  await expect(dialog.getByLabel("Who gets it")).toHaveValue("owners");
  await dialog.getByLabel("Message").fill("Your Pro plan starts today. Call 0800 000 0000 if you need help.");
  await expect(dialog.getByTestId("message-preview")).toContainText("Message from Bukzora: Your Pro plan starts today.");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Sent to 1 person.")).toBeVisible();
  await expect(page.getByText("Sent a message in the app")).toBeVisible();

  const inbox = await (await api.get("/api/v1/notifications", { headers: bearer })).json();
  expect(inbox.data.items[0]).toMatchObject({ kind: "bizora.message", actorName: "Bukzora", data: { summary: "Your Pro plan starts today. Call 0800 000 0000 if you need help." } });
});
