import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { shop, signIn } from "./voice-helpers";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

/** A PNG header is all the photo checks read. */
function png(width: number, height: number) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(`pixels ${Math.random()}`)]).toString("base64");
}

// ADR-103: on Free, 2 photos a product, 5 items online at a time; the owner is told, and Settings › Plan says so.
test("a Free owner sees the photo and online item limits, and where to upgrade", async ({ page, request }) => {
  test.setTimeout(120_000);
  const owner = await shop(request);
  // The e2e server gives new shops the unlimited plan: put this one on Free.
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`UPDATE organization_plans SET plan_code = 'free' WHERE tenant_id = (SELECT m.tenant_id FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ${owner.email} LIMIT 1)`;
  await sql.end();

  for (let n = 0; n < 2; n += 1) {
    const added = await request.post(`/api/v1/products/${owner.productId}/photos`, { headers: owner.headers, data: { contentType: "image/png", dataBase64: png(400, 400) } });
    expect(added.status()).toBe(201);
  }
  const third = await request.post(`/api/v1/products/${owner.productId}/photos`, { headers: owner.headers, data: { contentType: "image/png", dataBase64: png(400, 400) } });
  expect(third.status()).toBe(402);
  for (const name of ["Beans 25kg", "Garri 10kg", "Palm oil 25L", "Sugar 50kg"]) {
    const made = await request.post("/api/v1/products", { headers: owner.headers, data: { name, baseUnit: "bag", priceMinor: "500000" } });
    expect(made.ok()).toBeTruthy();
  }
  const all = await request.post("/api/v1/online/listings/add-all", { headers: owner.headers, data: {} });
  expect((await all.json()).data).toEqual({ added: 5, limitedTo: null });

  await signIn(page, owner.email);
  await page.goto(`/app/stock/${owner.productId}`);
  await expect(page.getByTestId("product-photos-plan")).toContainText("Your Free plan allows 2 photos a product.");
  await expect(page.getByTestId("product-photos-plan").getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/app/settings?tab=plan");
  await expect(page.getByTestId("add-product-photo")).toHaveCount(0);

  await page.goto("/app/online");
  await expect(page.getByTestId("online-items-plan")).toContainText("Your Free plan shows 5 items online at a time. Remove one to add another");
  await expect(page.getByRole("button", { name: "Add items" })).toBeDisabled();

  await page.goto("/app/settings?tab=plan");
  await expect(page.getByTestId("plan-shows-productPhotos")).toHaveText("2");
  await expect(page.getByTestId("plan-shows-homePhotos")).toHaveText("2");
  await expect(page.getByTestId("plan-shows-onlineItems")).toHaveText("5");
});
