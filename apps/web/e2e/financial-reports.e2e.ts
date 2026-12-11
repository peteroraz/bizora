import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-100: the owner opens Reports: profit and loss, what the business owns and owes, money in and out, who owes and
// how long, and stock value, all from the same books, with a spreadsheet to download.
test.use({ viewport: { width: 390, height: 844 } });

test("the owner reads the financial reports and downloads one", async ({ page, request }) => {
  const owner = await shop(request);
  // 2 bags of rice for cash: 150,000.00, from 10 bags that cost 60,000.00 each.
  const sold = await request.post("/api/v1/sales", { headers: { ...owner.headers, "idempotency-key": crypto.randomUUID() }, data: { lines: [{ productId: owner.productId, quantity: "2", unit: "bag" }], payments: [{ method: "cash", amountMinor: "15000000" }] } });
  expect(sold.ok()).toBeTruthy();

  await signIn(page, owner.email);
  await page.goto("/app/reports");
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
  const pl = page.getByTestId("report-pl");
  await expect(pl.getByTestId("pl-revenue")).toContainText("150,000");
  await expect(pl.getByTestId("pl-profit")).toContainText("Profit");
  await expect(pl.getByTestId("pl-profit")).toContainText("30,000");

  const csv = page.waitForResponse((response) => response.url().includes("/api/v1/reports/profit-and-loss.csv"));
  await page.getByTestId("report-download").click();
  expect((await csv).status()).toBe(200);

  await page.getByTestId("report-tab-owns").click();
  await expect(page).toHaveURL(/tab=owns/);
  await expect(page.getByTestId("bs-balanced")).toHaveText("Both sides match: everything in the books is counted once.");

  await page.getByTestId("report-tab-money").click();
  await expect(page.getByTestId("report-cf")).toContainText("Sales");

  await page.getByTestId("report-tab-owed").click();
  await expect(page.getByTestId("ageing-customers")).toContainText("Customers who owe you");

  await page.getByTestId("report-tab-stock").click();
  await expect(page.getByTestId("report-stock")).toContainText("Rice 50kg");
  await expect(page.getByTestId("stock-cost")).toContainText("480,000");
});
