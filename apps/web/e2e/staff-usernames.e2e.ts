import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-122: the owner adds a cashier with no email; the cashier opens the link sent on WhatsApp, signs in with the
// temporary password, chooses their own, and works in the shop.

test.use({ viewport: { width: 360, height: 780 } });

test("the owner adds a cashier with no email, who signs in from the link and chooses their own password", async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const { email } = await shop(request);
  await signIn(page, email);
  await page.goto("/app/staff");

  const add = page.getByTestId("staff-login-add");
  await add.getByLabel("First name").fill("Ada");
  await add.getByLabel("Surname").fill("Okafor");
  await add.getByLabel("Phone number").fill("08031234567");
  await add.getByLabel("Job").selectOption("CASHIER");
  await add.getByTestId("staff-login-photo").setInputFiles({ name: "ada.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHElEQVR4nGNgYGD4z0AJYBzVMKphVMOohsGsAQA0SwEP1F0TmQAAAABJRU5ErkJggg==", "base64") });
  await expect(add.locator("img")).toHaveCount(1);
  await add.getByRole("button", { name: "Create login" }).click();

  const credentials = page.getByTestId("staff-login-credentials");
  await expect(credentials).toContainText("Send this to Ada:");
  const username = (await page.getByTestId("staff-login-username").textContent())!.trim();
  const temporary = (await page.getByTestId("staff-login-password").textContent())!.trim();
  expect(username).toMatch(/^ada@[a-z0-9-]+$/);
  expect(temporary).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const whatsApp = await page.getByTestId("staff-login-whatsapp").getAttribute("href");
  expect(whatsApp).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=/);
  const link = decodeURIComponent(whatsApp!).match(/Open: (\S+)/)![1]!;

  // In the list, with how they sign in and that they have not yet.
  const row = page.getByTestId("staff-person").filter({ hasText: "Ada Okafor" });
  await expect(row).toContainText(`Signs in with ${username}`);
  await expect(row.getByTestId("staff-not-signed-in")).toHaveText("Not signed in yet");
  // The photo shows in the list.
  await expect.poll(() => row.getByTestId("staff-photo").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  // Ada's own phone: the link fills in the username.
  const phone = await browser.newContext({ viewport: { width: 360, height: 780 } });
  const ada = await phone.newPage();
  await ada.goto(new URL(link).pathname + new URL(link).search);
  await expect(ada.getByLabel("Email or username")).toHaveValue(username);
  await ada.getByLabel("Password").fill(temporary);
  await ada.getByRole("button", { name: "Sign in" }).click();
  await expect(ada.getByRole("heading", { name: "Choose your own password" })).toBeVisible();
  await ada.getByLabel("Password", { exact: true }).fill("Ada!Shop2026x");
  await ada.getByLabel("Confirm password", { exact: true }).fill("Ada!Shop2026x");
  await ada.getByRole("button", { name: "Save and continue" }).click();
  await expect(ada).toHaveURL(/\/app/);

  // Next time she signs in with the username and her own password.
  await phone.clearCookies();
  await ada.goto("/login");
  await ada.getByLabel("Email or username").fill(username.toUpperCase());
  await ada.getByLabel("Password").fill("Ada!Shop2026x");
  await ada.getByRole("button", { name: "Sign in" }).click();
  await expect(ada).toHaveURL(/\/app/);
  await phone.close();

  await page.reload();
  await expect(page.getByTestId("staff-person").filter({ hasText: "Ada Okafor" }).getByTestId("staff-not-signed-in")).toHaveCount(0);
});
