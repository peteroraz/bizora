import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// ADR-088: an owner asks to upgrade; Bizora sets its bank details and sends an offer; the owner says they paid.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bizora answers an upgrade request with an offer and sees when the owner pays", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Chika Phones ${stamp}`;
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@chika.test`, password, displayName: "Chika Owner", organizationName: shopName, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken } = (await registered.json()).data as { accessToken: string };
  const owner = { authorization: `Bearer ${accessToken}` };
  const asked = await api.post("/api/v1/plan/request", { headers: owner, data: { planCode: "growth", months: 1, note: "Two more staff for December" } });
  expect(asked.status()).toBe(201);
  const reference = (await asked.json()).data.request.reference as string;

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Upgrades" }).click();
  await page.getByTestId("edit-bizora-details").click();
  const details = page.getByRole("dialog", { name: "Change Bizora’s details" });
  await details.getByLabel("Bank", { exact: true }).fill("GTBank");
  await details.getByLabel("Account name").fill("Bizora Technologies Ltd");
  await details.getByLabel("Account number").fill("0123456789");
  await details.getByLabel("Why are you doing this?").fill("Our billing account");
  await details.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bizora-details")).toContainText("GTBank, 0123456789");

  const card = page.getByTestId(`request-${reference}`);
  await expect(card).toContainText(shopName);
  await expect(card).toContainText("Two more staff for December");
  await card.getByTestId(`offer-${reference}`).click();
  const offer = page.getByRole("dialog", { name: `Offer for ${shopName}` });
  await offer.getByLabel("Plan").selectOption({ label: "Growth" });
  await offer.getByLabel("Length").selectOption("1");
  await offer.getByLabel("Price (naira)").fill("15,000");
  await offer.getByLabel("Message to the owner").fill("Welcome to Growth.");
  await offer.getByRole("button", { name: "Confirm" }).click();
  await expect(card).toContainText("Offer sent");
  await expect(card).toContainText("₦15,000");

  const mine = (await (await api.get("/api/v1/plan/request", { headers: owner })).json()).data;
  expect(mine.offer).toMatchObject({ planName: "Growth", months: 1, priceMinor: "1500000", message: "Welcome to Growth." });
  expect(mine.pay).toMatchObject({ bankName: "GTBank", accountNumber: "0123456789", reference });
  expect((await api.post("/api/v1/plan/request/paid", { headers: owner, data: { note: "GTB 10:42" } })).status()).toBe(201);

  await page.reload();
  await expect(card).toContainText("Says they paid");
  await expect(card).toContainText("GTB 10:42");
  await expect(card.getByRole("link", { name: "Record the payment" })).toBeVisible();
});
