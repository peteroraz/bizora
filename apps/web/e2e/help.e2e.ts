import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-085: a trader reports a problem from the account menu and sees it in Help.
test("a trader reports a problem from the account menu and sees it listed", async ({ page, request }) => {
  const owner = await shop(request);
  await signIn(page, owner.email);
  await page.goto("/app/stock");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Help and report a problem" }).click();
  await expect(page).toHaveURL(/\/app\/help\?from=%2Fapp%2Fstock$/);
  await expect(page.getByRole("heading", { name: "Help" })).toBeVisible();

  const send = page.getByRole("button", { name: "Send to Bizora support" });
  await expect(send).toBeDisabled();
  await page.getByRole("radio", { name: "An idea" }).click();
  await page.getByLabel("What would help you?").fill("Let me print a price list for the shelf.");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/support/reports") && response.request().method() === "POST");
  await send.click();
  expect((await saved).status()).toBe(201);
  const report = page.getByTestId("help-report").first();
  await expect(report).toContainText("Let me print a price list for the shelf.");
  await expect(report).toContainText("Received");
});
