import { expect, test, type Page } from "@playwright/test";

// ADR-089: Finance sees plans ending soon and money received, and can download it.

async function signInWithGoogle(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("Bukzora staff see plans ending soon and download the payments", async ({ page }) => {
  await signInWithGoogle(page, "lead@bizora.test");
  await page.getByRole("link", { name: "Payments" }).click();
  await expect(page.getByRole("heading", { name: "Ending in the next 14 days" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ended in the last 14 days" })).toBeVisible();
  await expect(page.getByTestId("payments-total")).toContainText("Void payments are not counted.");
  const download = page.waitForEvent("download");
  await page.getByTestId("payments-csv").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^bizora-payments-\d{4}-\d{2}-to-\d{4}-\d{2}\.csv$/);
});
