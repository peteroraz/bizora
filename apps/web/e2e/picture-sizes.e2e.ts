import { expect, test, type Page } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-091: a full-size phone photo (4,000 × 3,000 pixels, several MB) is shrunk on the phone and accepted everywhere a
// picture is taken: product photos, the online welcome page and support reports.

/** A busy 4,000 × 3,000 photo saved at high quality, like a phone camera's: several megabytes. */
async function phonePhoto(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000;
    canvas.height = 3000;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const block = 4;
    for (let y = 0; y < canvas.height; y += block) {
      for (let x = 0; x < canvas.width; x += block) {
        context.fillStyle = `rgb(${(x * 7 + y * 3 + Math.random() * 90) % 256},${(y * 5 + Math.random() * 90) % 256},${(x + Math.random() * 120) % 256})`;
        context.fillRect(x, y, block, block);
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
  return { name: "IMG_20261205_101500.jpg", mimeType: "image/jpeg", buffer };
}

test("a full-size phone photo is accepted for a product, the welcome page and a support report", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { email, headers, productId } = await shop(request);
  const handle = `mama-chi-${Date.now().toString(36)}`;
  expect((await request.patch("/api/v1/organizations/current/profile", { headers, data: { handle } })).ok()).toBeTruthy();
  await signIn(page, email);
  const photo = await phonePhoto(page);

  // Product photo.
  await page.goto(`/app/stock/${productId}`);
  const sentPhoto = page.waitForResponse((response) => response.url().endsWith(`/api/v1/products/${productId}/photos`) && response.request().method() === "POST");
  await page.getByTestId("add-product-photo").setInputFiles(photo);
  expect((await sentPhoto).status()).toBe(201);
  await expect(page.getByText("1 of 5")).toBeVisible();

  // Online welcome page photo.
  await page.goto("/app/online");
  const sentHome = page.waitForResponse((response) => response.url().endsWith("/api/v1/online/home-photos") && response.request().method() === "POST");
  await page.getByTestId("home-photo-input").setInputFiles(photo);
  const home = await sentHome;
  expect(home.status()).toBe(201);
  expect(home.request().postData()?.length ?? 0).toBeLessThan(800 * 1024);
  await expect(page.getByRole("img", { name: "Welcome photo 1" })).toBeVisible();

  // A screenshot for Bukzora support.
  // The page must be running before a file is picked, or the pick is lost on a slow machine: its own list of reports
  // is fetched once it is.
  const helpReady = page.waitForResponse((response) => response.url().endsWith("/api/v1/support/reports") && response.request().method() === "GET");
  await page.goto("/app/help");
  await helpReady;
  // Within the page itself: on a slow machine a second copy of the screen can be on the page for a moment.
  await page.getByRole("main").getByLabel("Add a screenshot").setInputFiles(photo);
  await expect(page.getByText("Screenshot added")).toBeVisible();
  await page.getByTestId("help-message").fill("The receipt did not print after a cash sale.");
  const sentReport = page.waitForResponse((response) => response.url().endsWith("/api/v1/support/reports") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Send to Bukzora support" }).click();
  expect((await sentReport).status()).toBe(201);
});
