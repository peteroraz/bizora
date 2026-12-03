import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// Selling a plan by hand (ADR-087): set a price, record a payment, switch the plan on, end it early.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bizora staff price a plan, record a payment, switch the plan on and end it", async ({ page }) => {
  const stamp = Date.now();
  const shopName = `Mama Chi Provisions ${stamp}`;
  const api = await apiRequest.newContext({ baseURL: API });
  const registered = await api.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email: `owner-${stamp}@mamachi.test`, password, displayName: "Chi Owner", organizationName: shopName, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", industryCode: "general-retail" },
  });
  expect(registered.status()).toBe(201);
  const { accessToken } = (await registered.json()).data as { accessToken: string };
  const plan = async () => (await (await api.get("/api/v1/plan", { headers: { authorization: `Bearer ${accessToken}` } })).json()).data.plan;
  expect((await plan()).code).toBe("free");

  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Plans" }).click();
  await expect(page.getByTestId("plan-growth")).toBeVisible();
  await page.getByTestId("prices-growth").click();
  const prices = page.getByRole("dialog", { name: "Prices for Growth" });
  await prices.getByLabel("1 month").fill("15,000");
  await prices.getByLabel("Why are you doing this?").fill("Launch prices for Growth");
  await prices.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("plan-growth")).toContainText("1 month: ₦15,000");

  await page.getByRole("link", { name: "Find" }).click();
  await page.getByPlaceholder(/^Business name, link name, owner email/).fill(`owner-${stamp}@mamachi`);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: shopName }).click();
  await expect(page.getByTestId("billing-current")).toContainText("Free");

  await page.getByTestId("record-payment").click();
  const record = page.getByRole("dialog", { name: "Record a payment" });
  await record.getByLabel("Amount (naira)").fill("15,000");
  await record.getByLabel("Bank or POS reference").fill("GTB 778812");
  await record.getByLabel("Why are you doing this?").fill("Transfer seen in the Bizora account");
  await record.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Payment recorded")).toBeVisible();
  await expect(page.getByText("Not used yet")).toBeVisible();

  await page.getByTestId("start-plan").click();
  const start = page.getByRole("dialog", { name: "Switch a paid plan on" });
  await start.getByLabel("Plan").selectOption({ label: "Growth" });
  await start.getByLabel("Length").selectOption("1");
  await start.getByLabel("Payment").selectOption({ index: 1 });
  await start.getByLabel("Starts").selectOption("today");
  await start.getByLabel("Why are you doing this?").fill("Paid for one month of Growth");
  await start.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Plan switched on")).toBeVisible();
  await expect(page.getByTestId("billing-current")).toContainText("paid until");
  await expect(page.getByTestId("period-running")).toContainText("Growth");
  expect(await plan()).toMatchObject({ code: "growth", source: "payment" });

  await page.getByTestId("period-running").getByRole("button", { name: "End now" }).click();
  const end = page.getByRole("dialog", { name: "End Growth now" });
  await end.getByLabel("Why are you doing this?").fill("Owner asked for a refund");
  await end.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByTestId("period-ended")).toBeVisible();
  expect((await plan()).code).toBe("free");
});
