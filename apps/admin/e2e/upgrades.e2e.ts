import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// ADR-097: an owner asks for a plan at the price shown; Bukzora makes the offer as asked; the owner accepts the terms
// and sends what they paid with a photo; Bukzora records it and reviews the upgrade before switching the plan on.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";
// The smallest PNG: one transparent pixel.
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora makes the offer, records the payment and reviews the upgrade, changing nothing the owner sent", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Chika Phones ${stamp}`;
  await signInWithGoogle(page, "lead@bizora.test");
  await expect(page.getByText("Signed in as lead@bizora.test")).toBeVisible();

  // Bukzora's prices and bank details, set the way staff do.
  const admin = { "x-bizora-admin": "1" };
  const priced = await page.request.put("/api/admin/v1/plans/pro/prices", { headers: admin, data: { currency: "NGN", prices: [{ months: 6, priceMinor: "12000000" }], reason: "Prices for the upgrade test" } });
  expect(priced.status()).toBe(200);
  await page.getByRole("link", { name: "Upgrades" }).click();
  await page.getByTestId("edit-bizora-details").click();
  const details = page.getByRole("dialog", { name: "Change Bukzora’s details" });
  await details.getByLabel("Bank", { exact: true }).fill("GTBank");
  await details.getByLabel("Account name").fill("Bukzora Technologies Ltd");
  await details.getByLabel("Account number").fill("0123456789");
  await details.getByLabel("Why are you doing this?").fill("Our billing account");
  await details.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("bizora-details")).toContainText("GTBank, 0123456789");

  // The owner sees the price and asks.
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@chika.test`, password, displayName: "Chika Owner", organizationName: shopName, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken } = (await registered.json()).data as { accessToken: string };
  const owner = { authorization: `Bearer ${accessToken}` };
  const options = (await (await api.get("/api/v1/plan/options", { headers: owner })).json()).data;
  expect(JSON.stringify(options)).toContain("12000000");
  const asked = await api.post("/api/v1/plan/request", { headers: owner, data: { planCode: "pro", months: 6, note: "Two more shops for December" } });
  expect(asked.status()).toBe(201);
  const reference = (await asked.json()).data.request.reference as string;

  // Staff are told, with the whole request, and tapping it opens the request.
  await page.reload();
  await expect(page.getByTestId("admin-inbox-count")).toBeVisible();
  await page.getByTestId("admin-inbox").click();
  const told = page.getByTestId("admin-inbox-item").filter({ hasText: shopName }).first();
  await expect(told).toContainText("₦120,000");
  await told.click();
  await expect(page.getByTestId("upgrade-request")).toBeVisible();
  await expect(page.getByTestId("upgrade-asked")).toContainText("Business");
  await expect(page.getByTestId("upgrade-asked")).toContainText("6 months");
  await expect(page.getByTestId("upgrade-asked")).toContainText("₦120,000");
  await expect(page.getByTestId("upgrade-asked")).toContainText("Two more shops for December");
  await expect(page.getByTestId("upgrade-business")).toContainText(shopName);
  await expect(page.getByTestId("see-business")).toHaveAttribute("href", /^\/businesses\//);
  // Nothing the business sent can be typed over.
  await expect(page.getByTestId("upgrade-asked").locator("input, textarea, select")).toHaveCount(0);

  // Make offer: exactly the request, nothing to type.
  await page.getByTestId("make-offer").click();
  const offer = page.getByRole("dialog", { name: "Make the offer" });
  await expect(offer).toContainText("₦120,000");
  await expect(offer.locator("input, textarea, select")).toHaveCount(0);
  await offer.getByRole("button", { name: "Send offer" }).click();
  await expect(page.getByTestId("upgrade-offer")).toContainText("not accepted yet");

  // The owner must accept the terms before seeing where to pay, then sends what they paid.
  let mine = (await (await api.get("/api/v1/plan/request", { headers: owner })).json()).data;
  expect(mine.pay).toBeNull();
  expect(mine.terms.refundPolicy.length).toBeGreaterThan(50);
  expect((await api.post("/api/v1/plan/request/payment", { headers: owner, data: { amountMinor: "12000000", method: "transfer", paidOn: new Date().toISOString().slice(0, 10), evidence: { contentType: "image/png", dataBase64: PIXEL } } })).status()).toBe(409);
  expect((await api.post("/api/v1/plan/request/terms", { headers: owner, data: { version: mine.terms.version, accept: true } })).status()).toBe(200);
  mine = (await (await api.get("/api/v1/plan/request", { headers: owner })).json()).data;
  expect(mine.pay).toMatchObject({ bankName: "GTBank", accountNumber: "0123456789", reference });
  const paid = await api.post("/api/v1/plan/request/payment", {
    headers: owner,
    data: { amountMinor: "12000000", method: "transfer", paidOn: new Date().toISOString().slice(0, 10), reference: "GTB-77120", note: "Paid from Chika's account", evidence: { contentType: "image/png", dataBase64: PIXEL } },
  });
  expect(paid.status()).toBe(200);

  // Bukzora sees the evidence and how they paid, and records it as sent.
  await page.reload();
  await expect(page.getByTestId("upgrade-evidence")).toContainText("Bank transfer");
  await expect(page.getByTestId("upgrade-evidence")).toContainText("GTB-77120");
  await expect(page.getByTestId("upgrade-evidence")).toContainText("Exactly the offer.");
  const photo = await page.request.get((await page.getByTestId("view-evidence").getAttribute("href")) ?? "");
  expect(photo.status()).toBe(200);
  expect(photo.headers()["content-type"]).toContain("image/png");
  await page.getByTestId("record-payment").click();
  const record = page.getByRole("dialog", { name: "Record this payment" });
  await expect(record.getByTestId("record-summary")).toContainText("₦120,000");
  await expect(record.getByTestId("record-summary")).toContainText("Bank transfer");
  await expect(record.locator("input:not([type=checkbox]), textarea, select")).toHaveCount(0);
  await expect(record.getByRole("button", { name: "Record payment" })).toBeDisabled();
  await record.getByText("I have seen this money in Bukzora's account.").click();
  await record.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByTestId("upgrade-payment")).toContainText("Recorded by");
  // A super admin may do both steps; the page says so.
  await expect(page.getByTestId("upgrade-actions")).toContainText("As a super admin you may switch the plan on too");

  // Upgrade plan: reject first, which goes back to payment review…
  await page.getByTestId("upgrade-plan").click();
  let review = page.getByRole("dialog", { name: `Review ${reference} before switching the plan on` });
  await expect(review.getByTestId("review-summary")).toContainText(shopName);
  await expect(review.getByTestId("review-summary")).toContainText("Business, 6 months");
  await expect(review.getByTestId("review-summary")).toContainText("GTB-77120");
  await review.getByTestId("reject-upgrade").click();
  await review.getByLabel("Why reject it?").fill("Reference does not match the bank statement");
  await review.getByTestId("reject-confirm").click();
  await expect(page.getByTestId("upgrade-request")).toContainText("Payment to check");
  // The payment is voided and the evidence is back to check; the reason is on the timeline.
  await expect(page.getByTestId("upgrade-payment")).toHaveCount(0);
  await expect(page.getByTestId("upgrade-evidence")).toContainText("To check");

  // …then record again and confirm, which switches the plan on.
  await page.getByTestId("record-payment").click();
  const again = page.getByRole("dialog", { name: "Record this payment" });
  await again.getByText("I have seen this money in Bukzora's account.").click();
  await again.getByRole("button", { name: "Record payment" }).click();
  await page.getByTestId("upgrade-plan").click();
  review = page.getByRole("dialog", { name: `Review ${reference} before switching the plan on` });
  await review.getByTestId("confirm-upgrade").click();
  await expect(page.getByTestId("upgrade-request")).toContainText("Plan switched on");

  // Super admins and auditors see who did each step.
  const timeline = page.getByTestId("upgrade-timeline");
  for (const step of ["Asked for the upgrade", "Sent the offer", "Accepted the terms", "Sent what they paid", "Recorded the payment", "Rejected the upgrade", "Switched the plan on"]) await expect(timeline).toContainText(step);
  await expect(timeline).toContainText("Reference does not match the bank statement");
  mine = (await (await api.get("/api/v1/plan", { headers: owner })).json()).data;
  expect(JSON.stringify(mine)).toContain("Business");
});
