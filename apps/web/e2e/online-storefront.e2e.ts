import { expect, test } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";

const password = "LocalOnly!Passw0rd";

test.use({ viewport: { width: 360, height: 780 } });

/** A real PNG drawn in code, so the image optimiser can resize it. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, index) => [196, 120, 40][index % 3] ?? 0)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

test("ADR-078: the owner puts items online, and a customer sees prices and stock in words and can order on WhatsApp", async ({ page, request, browser }) => {
  test.setTimeout(150_000);
  const suffix = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const handle = `ada-${suffix}`;
  const email = `online.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Ada Owner", organizationName: "Ada Provisions", countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  const token = (await registered.json()).data.accessToken as string;
  const headers = { authorization: `Bearer ${token}` };
  expect((await request.patch("/api/v1/onboarding", { headers, data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ada Provisions", branchName: "Main" } })).ok()).toBeTruthy();
  expect((await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } })).ok()).toBeTruthy();
  const rice = (await (await request.post("/api/v1/products", { headers, data: { name: "Rice 50kg", baseUnit: "bag", priceMinor: "7500000", openingQuantity: "20", openingCostMinor: "120000000" } })).json()).data.product.id as string;
  await request.post("/api/v1/products", { headers, data: { name: "Beans 25kg", baseUnit: "bag", priceMinor: "4000000", openingQuantity: "20", openingCostMinor: "64000000" } });
  await request.post("/api/v1/products", { headers, data: { name: "Garri 10kg", baseUnit: "bag", priceMinor: "1200000", openingQuantity: "20", openingCostMinor: "19200000" } });
  expect((await request.post(`/api/v1/products/${rice}/photos`, { headers, data: { contentType: "image/png", dataBase64: png(400, 400).toString("base64") } })).ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Reached from the side menu, not only by its address.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("link", { name: "Bukzora Online" }).click();
  await expect(page).toHaveURL(/\/app\/online$/);
  await expect(page.getByTestId("online-screen")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByText("Nothing on your storefront yet")).toBeVisible();

  await page.getByRole("button", { name: "Add items" }).click();
  await page.getByRole("button", { name: "Add Rice 50kg" }).click();
  await expect(page.getByText("Rice 50kg added to your storefront.")).toBeVisible();
  // ADR-079: the rest in one go.
  await page.getByRole("button", { name: "Add all 2" }).click();
  await page.getByRole("button", { name: "Yes, add 2" }).click();
  await expect(page.getByText("2 items added to your storefront.")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).last().click();
  await expect(page.getByTestId("online-listing")).toHaveCount(3);

  // Welcome page photos, shrunk on the phone before sending.
  await page.getByTestId("home-photo-input").setInputFiles({ name: "shop-front.png", mimeType: "image/png", buffer: png(900, 600) });
  await expect(page.getByRole("img", { name: "Welcome photo 1" })).toBeVisible();

  await page.getByRole("button", { name: "Change Rice 50kg" }).click();
  await page.getByLabel("Promotion", { exact: true }).fill("10% off this week");
  await page.getByLabel("What customers should know").fill("Long grain. No stones.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

  await page.getByLabel("WhatsApp number for orders").fill("0803 123 4567");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved.")).toBeVisible();

  await page.getByRole("switch", { name: "Show my storefront online" }).click();
  await expect(page.getByText("Your storefront is online.")).toBeVisible();
  await expect(page.getByText("Online", { exact: true })).toBeVisible();
  await expect(page.getByTestId("share-row")).toBeVisible();

  // Groups, so customers can filter.
  const listed = (await (await request.get("/api/v1/online", { headers })).json()).data.online.listings as { id: string; name: string }[];
  for (const item of listed) {
    await request.patch(`/api/v1/online/listings/${item.id}`, { headers, data: { category: item.name.startsWith("Garri") ? "Swallow" : "Grains" } });
  }

  // A customer, not signed in, opens the link from WhatsApp: the welcome page, with the owner's photo.
  const visitor = await (await browser.newContext({ viewport: { width: 360, height: 780 } })).newPage();
  await visitor.goto(`/${handle}`);
  await expect(visitor.getByTestId("storefront-welcome")).toBeVisible();
  await expect(visitor.getByRole("img", { name: "Photo 1 of 1 of Ada Provisions" })).toHaveAttribute("src", /home-photos/);
  const welcome = visitor.getByTestId("welcome-button");
  await expect(welcome).toContainText("Welcome to Ada Provisions");
  await expect(welcome).toContainText("Tap to see our goods and services");
  // The deal shows under the button, for visitors who do not tap.
  await expect(visitor.getByRole("region", { name: "Deals" })).toContainText("Rice 50kg");
  await welcome.click();
  await expect(visitor).toHaveURL(new RegExp(`/${handle}/shop$`));
  await expect(visitor.getByTestId("storefront")).toBeVisible();
  const cards = visitor.locator('[data-testid="storefront-item"]:visible');
  await expect(cards).toHaveCount(3);

  // Search and group chips.
  await visitor.getByRole("searchbox", { name: "Search goods and services" }).fill("rice");
  await expect(cards).toHaveCount(1);
  await expect(visitor.getByText("1 item", { exact: true })).toBeVisible();
  await visitor.getByRole("searchbox", { name: "Search goods and services" }).fill("");
  await visitor.getByRole("button", { name: "Swallow" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Garri 10kg");
  await visitor.getByRole("button", { name: "All", exact: true }).click();
  await expect(cards).toHaveCount(3);
  const card = cards.filter({ hasText: "Rice 50kg" });
  await expect(card).toContainText("Rice 50kg");
  await expect(card).toContainText("75,000");
  await expect(card).toContainText("In stock");
  await expect(card).toContainText("10% off this week");
  // The photo comes through the image optimiser, resized.
  const photo = card.locator("img");
  await expect(photo).toHaveAttribute("src", /\/_next\/image\?url=%2Fapi%2Fv1%2Fpublic%2Fstorefronts/);
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  // Not on Google unless the owner says so; no cost or stock count on the page.
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const html = await visitor.content();
  expect(html).not.toContain("120000000");
  expect(html).not.toMatch(/"quantity"/);
  await expect(visitor.getByRole("link", { name: "Order on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/2348031234567\?text=.*Ada%20Provisions/);

  // The order list: two bags, sent as one WhatsApp message with the total.
  await visitor.getByRole("button", { name: "Add Rice 50kg to my list" }).click();
  await visitor.getByRole("button", { name: "One more Rice 50kg" }).first().click();
  await expect(visitor.getByTestId("order-list-bar")).toContainText("2 items on my list");
  await visitor.getByRole("button", { name: "Send my list" }).click();
  // The customer gives a name and phone; the order is saved with a number before WhatsApp opens (ADR-092).
  await visitor.route("https://wa.me/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>WhatsApp</p>" }));
  await visitor.getByLabel("Your name").fill("Bola Ade");
  await visitor.getByLabel("Your phone number").fill("08035550101");
  await visitor.getByLabel(/I agree that Ada Provisions may contact me/).check();
  await visitor.waitForTimeout(2600);
  const sent = visitor.waitForRequest((request) => request.url().startsWith("https://wa.me/2348031234567?text="));
  await visitor.getByTestId("order-list-send").click();
  const message = decodeURIComponent((await sent).url().split("?text=")[1] ?? "");
  expect(message).toContain("Hello Ada Provisions, I would like to order:");
  expect(message).toContain("Order W-1001");
  expect(message).toContain("2 × Rice 50kg (₦75,000 each)");
  expect(message).toContain("Total: ₦150,000");
  await visitor.goto(`/${handle}/shop`);
  await expect(visitor.getByTestId("order-list-bar")).toHaveCount(0);

  await card.getByRole("link", { name: "Rice 50kg" }).click();
  await expect(visitor.getByTestId("storefront-item-page")).toBeVisible();
  await expect(visitor.getByRole("heading", { name: "Rice 50kg" })).toBeVisible();
  await expect(visitor.getByText("Long grain. No stones.")).toBeVisible();
  await expect(visitor.getByText("per bag")).toBeVisible();

  // Instagram: the picture to download and the steps, since websites cannot post there.
  await visitor.getByRole("button", { name: "Instagram" }).click();
  await expect(visitor.getByRole("dialog")).toContainText("Download the picture below.");
  const storyHref = await visitor.getByRole("link", { name: "Download story picture" }).getAttribute("href");
  const story = await visitor.request.get(storyHref ?? "/missing");
  expect(story.headers()["content-type"]).toContain("image/png");
  expect(story.headers()["content-disposition"]).toContain("attachment");
  const square = await visitor.request.get(`/${handle}/card/square`);
  expect(square.headers()["content-type"]).toContain("image/png");

  // On Google only after the owner turns it on.
  await page.getByRole("switch", { name: "Show my storefront on Google" }).click();
  await expect(page.getByText("Google can now list your storefront.")).toBeVisible();
  const sitemap = await (await visitor.request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`/${handle}/p/rice-50kg`);
  expect(sitemap).toContain(`/${handle}/shop`);
  const robots = await (await visitor.request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /app");
  // ADR-139: the front page is listed too, and an item tells search engines its price and stock in their format. (An
  // item page nobody opened yet: pages keep a storefront for a minute, so ones seen before the switch show it later.)
  expect(sitemap).toMatch(/<loc>[^<]*\/<\/loc>/);
  await visitor.goto(`/${handle}/p/beans-25kg`);
  const described = JSON.parse((await visitor.locator('script[type="application/ld+json"]').first().textContent()) ?? "{}");
  expect(described).toMatchObject({ "@type": "Product", name: "Beans 25kg", offers: { price: "40000.00", priceCurrency: "NGN", availability: "https://schema.org/InStock" } });

  // Taken offline: the link shows the business's details again.
  await page.getByRole("switch", { name: "Show my storefront online" }).click();
  await expect(page.getByText("Your storefront is offline.")).toBeVisible();
  const gone = await visitor.request.get(`/api/v1/public/storefronts/${handle}`);
  expect(gone.status()).toBe(404);
});
