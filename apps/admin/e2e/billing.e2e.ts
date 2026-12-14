import { expect, request as apiRequest, test, type Page } from "@playwright/test";

// Selling a plan by hand (ADR-087): set a price, record a payment, switch the plan on, end it early.

const API = "http://localhost:3021";
const password = "LocalOnly!Passw0rd";

/** A busy 4,000 × 3,000 photo saved at high quality, like a phone camera's: several megabytes. */
async function phonePhoto(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000;
    canvas.height = 3000;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    for (let y = 0; y < canvas.height; y += 4) {
      for (let x = 0; x < canvas.width; x += 4) {
        context.fillStyle = `rgb(${(x * 7 + y * 3 + Math.random() * 90) % 256},${(y * 5 + Math.random() * 90) % 256},${(x + Math.random() * 120) % 256})`;
        context.fillRect(x, y, 4, 4);
      }
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary);
  });
  const buffer = Buffer.from(base64, "base64");
  expect(buffer.length).toBeGreaterThan(2 * 1024 * 1024);
  return { name: "transfer-slip.jpg", mimeType: "image/jpeg", buffer };
}

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff price a plan, record a payment, switch the plan on and end it", async ({ page }) => {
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
  await record.getByLabel("Why are you doing this?").fill("Transfer seen in the Bukzora account");
  // A full-size phone photo of the transfer slip is shrunk to fit (ADR-091).
  await record.getByLabel("Proof of payment").setInputFiles(await phonePhoto(page));
  const sent = page.waitForResponse((response) => /\/payments$/.test(response.url()) && response.request().method() === "POST");
  await record.getByRole("button", { name: "Confirm" }).click();
  expect((await sent).status()).toBe(201);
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
