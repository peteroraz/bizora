import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// Fixing stock values and starting stock afresh (ADR-110), as Vigofoods needed on 16 Dec 2026.

test.use({ viewport: { width: 360, height: 780 } });

test("the owner corrects Indomie's stock value, resets one item, then resets the whole shop", async ({ page, request }) => {
  const { email, headers } = await shop(request);
  // Stock entered before the fix: 10 cartons of Indomie valued at only ₦7,500 each.
  const created = await request.post("/api/v1/products", {
    headers,
    data: { name: "Indomie Super pack", baseUnit: "carton", priceMinor: "1500000", openingQuantity: "10", openingCostMinor: "7500000" },
  });
  const indomie = (await created.json()).data.product.id as string;
  // Opening stock with no cost at all: counts as nothing.
  await request.post("/api/v1/products", { headers, data: { name: "Knorr Chicken cubes", baseUnit: "pack", priceMinor: "220000", openingQuantity: "33" } });

  await signIn(page, email);
  await page.goto("/app/stock");
  await expect(page.getByTestId("stock-without-cost")).toContainText("1 product in stock has no cost yet");

  await page.goto(`/app/stock/${indomie}`);
  const value = page.getByTestId("correct-value");
  await expect(value).toContainText("valued at ₦75,000.00: ₦7,500.00 per carton");
  await value.getByLabel("What one cost").fill("14,500");
  await value.getByLabel("Why?").fill("Opening stock was entered at the wrong cost");
  await value.getByRole("button", { name: "Correct the value" }).click();
  await expect(page.getByText("Stock value corrected from ₦75,000.00 to ₦145,000.00.")).toBeVisible();
  const history = page.getByTestId("product-history");
  await expect(history).toContainText("Value corrected · Corrected");
  await expect(history).toContainText("+₦70,000.00");

  const reset = page.getByTestId("reset-item");
  await reset.getByTestId("reset-item-open").click();
  await reset.getByLabel("Why?").fill("Starting Indomie afresh");
  await reset.getByTestId("reset-item-confirm").click();
  await expect(page.getByText("Indomie Super pack was reset. Record its stock and prices afresh.")).toBeVisible();
  await expect(history).toContainText("Stock reset · Started afresh");
  await expect(history).toContainText("Reason: Stock reset: Starting Indomie afresh");
  // The name and history stay; stock and value are gone.
  await expect(page.getByRole("heading", { name: "Indomie Super pack" })).toBeVisible();
  await expect(page.getByTestId("correct-value")).toHaveCount(0);

  await page.goto("/app/stock");
  const all = page.getByTestId("reset-shop");
  await all.getByTestId("reset-shop-open").click();
  await all.getByLabel("Why?").fill("Starting the shop afresh");
  await expect(all.getByTestId("reset-shop-confirm")).toBeDisabled();
  await all.getByLabel("Type RESET to confirm").fill("reset");
  await all.getByTestId("reset-shop-confirm").click();
  await expect(all).toContainText(/\d+ products were reset\./);
  await expect(page.getByTestId("stock-cost-value")).toHaveText("₦0.00");
  await expect(page.getByTestId("stock-without-cost")).toHaveCount(0);
});
