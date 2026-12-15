import { expect, test, type Page } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-105: the app opens from the home-screen icon with no network, its main screens and the records already opened
// show what the phone saved, a delivery can be recorded offline, and a shop phone locks with no network.

test.use({ viewport: { width: 360, height: 780 } });

const password = "LocalOnly!Passw0rd";

/** Waits until the service worker has saved this screen on the phone. */
async function savedScreen(page: Page, path: string) {
  await expect
    .poll(
      () =>
        page.evaluate(async (screen) => {
          const pages = await caches.open("bizora-pages-v4");
          return Boolean(await pages.match(`${location.origin}${screen}`));
        }, path),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** Waits until the product list kept on this phone has the product. */
async function productOnPhone(page: Page, product: string) {
  await expect
    .poll(
      () =>
        page.evaluate(async (name) => {
          const db: IDBDatabase = await new Promise((resolve, reject) => {
            const opened = indexedDB.open("bizora-offline");
            opened.onsuccess = () => resolve(opened.result);
            opened.onerror = () => reject(opened.error);
          });
          if (!db.objectStoreNames.contains("cache")) {
            db.close();
            return false;
          }
          const kept: { key: string; products?: Record<string, { name: string }> }[] = await new Promise((resolve) => {
            const all = db.transaction("cache").objectStore("cache").getAll();
            all.onsuccess = () => resolve(all.result);
          });
          db.close();
          return kept.some((entry) => entry.key.startsWith("catalog:") && Object.values(entry.products ?? {}).some((item) => item.name === name));
        }, product),
      { timeout: 20_000 },
    )
    .toBe(true);
}

test("reopens from the home-screen icon with no network, with its main screens and the records opened before", async ({ page, context, request }) => {
  const business = await shop(request);
  await signIn(page, business.email);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Screens reached only by tapping are saved too: Home was reached from the sign-in page, never loaded whole here.
  await savedScreen(page, "/app");
  await savedScreen(page, "/app/customers");
  await savedScreen(page, "/app/debtors");

  // Open a customer's page by tapping, so it is saved, and the customer list once, so its answer is saved.
  await page.goto("/app/customers");
  await page.getByRole("link", { name: /Emeka Obi/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/app/customers/${business.customerId}$`));
  await expect(page.getByRole("heading", { name: "Emeka Obi" })).toBeVisible();
  await savedScreen(page, `/app/customers/${business.customerId}`);

  // The network drops, and the app is opened again from the home-screen icon.
  await context.setOffline(true);
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "No network" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Welcome, Ngozi Owner" })).toBeVisible();

  // The customer list shows what the phone saved, and says so.
  await page.goto("/app/customers");
  await expect(page.getByRole("link", { name: /Emeka Obi/ }).first()).toBeVisible();
  await expect(page.getByTestId("saved-copy")).toContainText("saved at");
  // Tapping a customer opens their saved page.
  await page.getByRole("link", { name: /Emeka Obi/ }).first().click();
  await expect(page.getByRole("heading", { name: "Emeka Obi" })).toBeVisible();

  // Debtors and Notifications open too.
  await page.goto("/app/debtors");
  await expect(page.getByRole("heading", { name: "No network" })).toHaveCount(0);
  await page.goto("/app/notifications");
  await expect(page.getByRole("heading", { name: "No network" })).toHaveCount(0);

  // A screen never opened on this phone says so, with a way back.
  await page.goto("/app/settings");
  await expect(page.getByRole("heading", { name: "No network" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
  await context.setOffline(false);
});

test("a delivery recorded with no network waits on the phone and is recorded once when the network is back", async ({ page, context, request }) => {
  const business = await shop(request);
  await signIn(page, business.email);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await productOnPhone(page, "Rice 50kg");
  await savedScreen(page, "/app/stock/delivery");
  const before = (await (await request.get(`/api/v1/products/${business.productId}`, { headers: business.headers })).json()).data.product.stock.quantity as string;

  await context.setOffline(true);
  await page.goto("/app/stock/delivery");
  await expect(page.getByRole("heading", { name: "Delivery with charges" })).toBeVisible();
  // The product search uses the products saved on this phone.
  await page.getByPlaceholder("Product name, barcode or supplier's code").fill("rice");
  await page.getByRole("button", { name: "Find", exact: true }).click();
  await page.getByRole("button", { name: "Rice 50kg" }).click();
  await page.getByLabel("The goods were").selectOption("cash");
  await page.getByLabel("Quantity").pressSequentially("4");
  await page.getByLabel("Cost of these goods").pressSequentially("280000");
  await page.getByRole("button", { name: "Save delivery" }).click();
  await expect(page.getByText("No network: the delivery is saved on this phone")).toBeVisible();
  await expect(page.getByText("1 change waiting to sync")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("1 change waiting to sync")).toHaveCount(0, { timeout: 30_000 });
  const after = (await (await request.get(`/api/v1/products/${business.productId}`, { headers: business.headers })).json()).data.product.stock.quantity as string;
  expect(BigInt(after) - BigInt(before)).toBe(4000n);
});

test("a shop phone locks with no network, and the next sign-in waits for the network", async ({ page, context, request }) => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `lock.${suffix}@bizora.test`;
  const registered = await request.post("/api/v1/auth/register", {
    data: { acceptTerms: true, email, password, displayName: "Ngozi Owner", organizationName: `Ngozi Lock ${suffix}`, countryCode: "NG", baseCurrencyCode: "NGN", timezone: "Africa/Lagos" },
  });
  expect(registered.ok()).toBeTruthy();
  const token = (await registered.json()).data.accessToken as string;
  await request.patch("/api/v1/onboarding", {
    headers: { authorization: `Bearer ${token}` },
    data: { countryCode: "NG", industryCode: "general-retail", baseCurrencyCode: "NGN", timezone: "Africa/Lagos", businessName: "Ngozi Lock", branchName: "Main Market" },
  });

  await signIn(page, email);
  await page.goto("/app/staff");
  await page.getByLabel("Name", { exact: true }).fill("Chika");
  await page.getByLabel("PIN (4 to 6 digits)").fill("4821");
  await page.getByLabel("Type the PIN again").fill("4821");
  await page.getByLabel("Role", { exact: true }).selectOption("CASHIER");
  await page.getByRole("button", { name: "Add staff" }).click();
  await expect(page.getByText("Staff added.")).toBeVisible();
  await page.getByLabel("Device name").fill("Counter phone");
  await page.getByRole("button", { name: "Turn on Shop mode here" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await page.getByRole("button", { name: /Chika/ }).click();
  for (const digit of ["4", "8", "2", "1"]) await page.getByRole("button", { name: `Digit ${digit}` }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await savedScreen(page, "/shop");
  await savedScreen(page, "/app");

  // No network, and the cashier locks the phone: it locks, and the PIN screen says sign-in waits for the network.
  await context.setOffline(true);
  await page.getByRole("button", { name: "Lock this device and return to the staff list" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(page.getByTestId("shop-offline")).toContainText("Staff sign in with their PIN when the network is back.");
  // The cashier's screens are gone from the phone: opening the app shows the PIN screen.
  await page.goto("/app");
  await expect(page.getByTestId("shop-offline")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock this device and return to the staff list" })).toHaveCount(0);

  // The network is back: the cashier's sign-in is ended, and the staff list shows.
  await context.setOffline(false);
  await expect(page.getByRole("heading", { name: "Who is selling?" })).toBeVisible();
  await page.goto("/app");
  await expect(page).toHaveURL(/\/shop$/);
});
