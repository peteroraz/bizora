import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { shop, signIn } from "./voice-helpers";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

// ADR-090: deliveries and counts add goods that are not in your products yet; photo and voice reads stop at the
// day's allowance.

const password = "LocalOnly!Passw0rd";
// A real 1×1 PNG, so the phone-side resizing runs as it would on a photo.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("a delivery adds a new product with its selling price, and takes a similar name as the product you have", async ({ page, request }) => {
  const { email, headers, productId } = await shop(request);
  await signIn(page, email);
  await page.goto("/app/stock/receive");
  await page.locator('input[accept=".csv,text/csv"]').setInputFiles({
    name: "delivery.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Product,Quantity,Unit,Cost,Supplier,Paid,Ref\nSemovita 10kg,4,bag,38000,Golden Foods,owed,INV-7\nRice 50 kg,2,bag,144000,Golden Foods,owed,INV-7\n"),
  });
  await page.getByRole("button", { name: "Check rows" }).click();
  await expect(page.getByText("All rows look right: 2 new, 0 updates.")).toBeVisible();

  const box = page.getByTestId("import-new-items");
  await expect(box).toContainText("2 items are not in your products");
  await expect(box.getByTestId("import-new-item").filter({ hasText: "Semovita 10kg" })).toContainText("4 bag · row 1 · cost ₦9,500.00 per bag");
  await expect(page.getByLabel("How to add Semovita 10kg")).toHaveValue("product");
  await expect(page.getByLabel("How to add Rice 50 kg")).toHaveValue("similar");
  await expect(box.getByTestId("import-new-item").filter({ hasText: "Rice 50 kg" })).toContainText("2 bag · row 2 · cost ₦72,000.00 per bag");
  await expect(box).toContainText("Looks like Rice 50kg, already in your products.");
  await page.getByLabel("Selling price for Semovita 10kg").fill("11000");

  await page.getByRole("button", { name: "Save 2 rows" }).click();
  await expect(page.getByText("Saved: 2 new, 0 updated.")).toBeVisible();

  const semovita = (await (await request.get("/api/v1/products?q=semovita", { headers })).json()).data.items[0];
  expect(semovita).toMatchObject({ name: "Semovita 10kg", priceMinor: "1100000", trackStock: true, baseUnit: "bag" });
  const stockOf = async (id: string) => (await (await request.get(`/api/v1/products/${id}`, { headers })).json()).data.product.stock.quantity as string;
  expect(await stockOf(semovita.id)).toBe("4000");
  expect(await stockOf(productId)).toBe("12000");
});

test("a new business is pointed to Import or snap products from Say or snap stock", async ({ page, request }) => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `empty.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Tunde Owner", organizationName: `Tunde Phones ${suffix}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const headers = { authorization: `Bearer ${(await registered.json()).data.accessToken as string}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Tunde Phones", branchName: "Main" } })).ok()).toBeTruthy();
  await signIn(page, email);
  await page.goto("/app/stock/lists");
  const empty = page.getByTestId("stock-lists-empty");
  await expect(empty).toContainText("You have no products yet");
  await empty.getByRole("link", { name: "Import or snap products" }).click();
  await expect(page).toHaveURL(/\/app\/stock\/import$/);
  await expect(page.getByText("Say your products, or snap your price list or stock book")).toBeVisible();
});

test("photo and voice buttons warn when AI credits run low and stop when they are used up (ADR-120)", async ({ page, request }) => {
  const { email, headers } = await shop(request);
  // 7 credits this month for this business only; the fake reader's read costs 6.
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`UPDATE organization_plans SET limit_overrides = '{"ai_monthly_credits": 7}'::jsonb WHERE tenant_id = (SELECT m.tenant_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ${email} LIMIT 1)`;
  } finally {
    await sql.end();
  }
  expect((await request.post("/api/v1/captures", { headers, data: { target: "products", files: [{ mimeType: "image/png", data: PNG.toString("base64") }] } })).ok()).toBeTruthy();

  await signIn(page, email);
  await page.goto("/app/stock/import");
  await expect(page.getByTestId("capture-remaining")).toHaveText("Only 1 AI credit left this month.");
  await expect(page.getByTestId("capture-voice")).toBeEnabled();
  // A credit is left, so the read starts and finishes, a little over.
  await page.locator('input[accept="image/*,application/pdf,audio/*"]').setInputFiles({ name: "price-list.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByTestId("capture-remaining")).toContainText("No AI credits left this month. Type the rows, or try again from");
  await expect(page.getByTestId("capture-voice")).toBeDisabled();
  await expect(page.locator('input[accept="image/*,application/pdf,audio/*"]')).toBeDisabled();

  // Opening the screen again says the same, and the plan shows what was used.
  await page.reload();
  await expect(page.getByTestId("capture-remaining")).toContainText("No AI credits left this month.");
  await expect(page.getByTestId("capture-voice")).toBeDisabled();
  await page.goto("/app/settings?tab=plan");
  await expect(page.getByTestId("plan-ai-credits")).toContainText("12 of 7 used. Renews on");
});
