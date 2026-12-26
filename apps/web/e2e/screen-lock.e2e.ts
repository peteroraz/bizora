import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { password, shop, signIn } from "./voice-helpers";

// ADR-125: Bukzora locks after the business's minutes without a tap, and opens with fingerprint or face, the
// Bukzora PIN or the password. While locked the API refuses everything, and a page opened then shows the lock alone.

test.use({ viewport: { width: 360, height: 780 } });

/** Chrome's own pretend fingerprint reader, which always says "yes, it's them". */
async function fingerprintReader(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

test("the owner sets up fingerprint and a PIN, locks, and opens it again with each", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { email } = await shop(request);
  await signIn(page, email);
  await fingerprintReader(page);

  // Just signed in: once they start using the page, a note offers to set it up.
  // The lock loads after the page, so a key pressed before then isn't seen: press until the note shows.
  await expect(async () => {
    await page.keyboard.press("Shift");
    await expect(page.getByTestId("screen-lock-note")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByTestId("screen-lock-note")).toContainText("Protect Bukzora when you step away");
  await page.getByTestId("screen-lock-note").getByRole("link", { name: "Set up" }).click();
  await expect(page).toHaveURL(/\/app\/settings\?tab=security#screen-lock$/);
  const settings = page.getByTestId("screen-lock-settings");
  await expect(settings).toContainText("Bukzora locks after 5 minutes without a tap");

  await settings.getByTestId("add-passkey").click();
  await expect(settings.getByTestId("screen-lock-message")).toHaveText("Fingerprint or face is set up on this device.");
  await expect(settings.getByTestId("passkey-row")).toHaveCount(1);
  await expect(settings.getByTestId("passkey-row")).toContainText("Chrome");
  // Set up: the note goes away.
  await expect(page.getByTestId("screen-lock-note")).toHaveCount(0);

  await settings.getByTestId("set-pin").click();
  await settings.getByTestId("new-pin").fill("2580");
  await settings.getByTestId("new-pin-again").fill("2580");
  await settings.getByTestId("save-pin").click();
  await expect(settings.getByTestId("screen-lock-message")).toHaveText("PIN saved.");
  await page.screenshot({ path: test.info().outputPath("settings.png"), fullPage: true });

  // Lock now: the screen is covered, and the API refuses the business's data.
  await settings.getByTestId("lock-now").click();
  const cover = page.getByTestId("screen-lock");
  await expect(cover.getByRole("heading", { name: "Bukzora is locked" })).toBeVisible();
  await expect(cover).toContainText("Ngozi Owner, open it to carry on where you left off.");
  // The cover shows at once; the API hears about it a moment later, in the background.
  await expect.poll(async () => (await page.request.get("/api/v1/products")).status()).toBe(423);
  await page.screenshot({ path: test.info().outputPath("locked.png") });
  await cover.getByTestId("unlock-passkey").click();
  await expect(cover).toBeHidden();
  expect((await page.request.get("/api/v1/products")).status()).toBe(200);

  // Locked, then the page is opened again: only the lock screen, and the PIN opens it.
  await page.getByTestId("lock-now").click();
  await expect(cover).toBeVisible();
  await page.goto("/app");
  await expect(cover.getByRole("heading", { name: "Bukzora is locked" })).toBeVisible();
  await cover.getByTestId("unlock-pin").fill("1111");
  await cover.getByRole("button", { name: "Open" }).click();
  await expect(cover.getByTestId("unlock-message")).toHaveText("That PIN is wrong. 4 tries left.");
  await cover.getByTestId("unlock-pin").fill("2580");
  await cover.getByRole("button", { name: "Open" }).click();
  await expect(cover).toBeHidden();
  await expect(page).toHaveURL(/\/app$/);

  // The password always opens it too.
  await page.goto("/app/settings?tab=security");
  await page.getByTestId("lock-now").click();
  await cover.getByTestId("use-password").click();
  await cover.getByTestId("unlock-password").fill(password);
  await cover.getByRole("button", { name: "Open" }).click();
  await expect(cover).toBeHidden();
});

test("it locks by itself after the business's minutes, and the owner can require fingerprint or face", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { email } = await shop(request);
  await page.clock.install();
  await signIn(page, email);
  await page.goto("/app/settings?tab=security");

  const rule = page.getByTestId("business-screen-lock");
  await rule.getByTestId("business-lock-minutes").selectOption("2");
  await expect(rule.getByTestId("business-lock-saved")).toHaveText("Saved. It applies the next time each screen locks.");
  await rule.getByTestId("unlock-method-passkey").check();
  await expect(rule.getByTestId("business-lock-saved")).toHaveText("Saved. It applies the next time each screen locks.");
  await page.reload();
  await expect(page.getByTestId("screen-lock-settings")).toContainText("Your business opens it with fingerprint or face, or your password.");

  // Two minutes and a little more without a tap. The lock loads just after the page, and a jump made before it
  // started counting is lost, so jump again until it locks.
  const cover = page.getByTestId("screen-lock");
  await expect(async () => {
    await page.clock.fastForward("02:15");
    await expect(cover.getByRole("heading", { name: "Bukzora is locked" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  // No fingerprint set up yet, and a PIN isn't allowed: the password opens it.
  await expect(cover).toContainText("Your business opens the lock with fingerprint or face");
  await expect(cover.getByTestId("unlock-pin")).toHaveCount(0);
  await cover.getByTestId("unlock-password").fill(password);
  await cover.getByRole("button", { name: "Open" }).click();
  await expect(cover).toBeHidden();
});

test("someone signs out a phone they left signed in, from their computer", async ({ page, browser, request }) => {
  test.setTimeout(120_000);
  const { email } = await shop(request);
  const phone = await browser.newContext({ viewport: { width: 360, height: 780 }, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
  const left = await phone.newPage();
  await signIn(left, email);

  await signIn(page, email);
  await page.goto("/app/settings?tab=security");
  // This computer, the phone, and the sign-in made when the business was set up.
  const list = page.getByTestId("signed-in-list");
  await expect(list.getByTestId("signed-in-row")).toHaveCount(3);
  await expect(list.getByTestId("signed-in-row").filter({ hasText: "This device" })).toHaveCount(1);
  const other = list.getByTestId("signed-in-row").filter({ hasText: "Android phone, Chrome" });
  await expect(other).toContainText("Signed in");
  await other.getByTestId("sign-out-device").click();
  await expect(list.getByTestId("signed-in-row")).toHaveCount(2);
  await expect(list.getByTestId("signed-in-row").filter({ hasText: "Android phone, Chrome" })).toHaveCount(0);

  // The phone is signed out the next time it asks for anything.
  await left.goto("/app/settings");
  await expect(left).toHaveURL(/\/login/);
  await phone.close();
});

test("in My Books: the person sets their own minutes, locks, and a page opened while locked shows the lock alone", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `chidi-${Date.now()}@lock-books.test`;
  expect((await page.request.post("/api/v1/auth/register", { data: { email, password, displayName: "Chidi Eze", intent: "my_books", acceptTerms: true } })).status()).toBe(201);
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora", { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'my_books', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  await page.goto("/me");
  await page.getByTestId("me-account-link").click();
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  const settings = page.getByTestId("screen-lock-settings");
  await settings.getByTestId("lock-minutes").selectOption("10");
  await expect(settings.getByTestId("screen-lock-message")).toHaveText("Saved.");
  await expect(settings).toContainText("Bukzora locks after 10 minutes without a tap");

  await settings.getByTestId("lock-now").click();
  const cover = page.getByTestId("screen-lock");
  await expect(cover).toBeVisible();
  await page.goto("/me");
  await expect(cover.getByRole("heading", { name: "Bukzora is locked" })).toBeVisible();
  await expect(page.getByTestId("me-account-link")).toHaveCount(0);
  await cover.getByTestId("unlock-password").fill(password);
  await cover.getByRole("button", { name: "Open" }).click();
  await expect(cover).toBeHidden();
  await expect(page.getByTestId("me-account-link")).toBeVisible();
});
