import { expect, test } from "@playwright/test";
import { shop, signIn } from "./voice-helpers";

// ADR-087/088: the owner sees their plan in Settings › Plan and asks Bizora to upgrade.
test("an owner sees their plan and asks Bizora for a bigger one", async ({ page, request }) => {
  const owner = await shop(request);
  await signIn(page, owner.email);
  await page.goto("/app/settings?tab=plan");
  // The e2e server gives new shops the unlimited plan so other tests are not stopped by Free's numbers.
  await expect(page.getByTestId("plan-name")).toHaveText("Unlimited (internal)");
  await expect(page.getByTestId("plan-limit-max_branches")).toContainText(/\d+ of \d+/);

  await page.getByTestId("ask-upgrade").click();
  await page.getByRole("radio", { name: /^Growth/ }).check();
  await page.getByLabel("For how long?").selectOption("3");
  await page.getByLabel("What do you need?").fill("A second shop at Computer Village from January.");
  const sent = page.waitForResponse((response) => response.url().endsWith("/api/v1/plan/request") && response.request().method() === "POST");
  await page.getByTestId("send-plan-request").click();
  expect((await sent).status()).toBe(201);
  await expect(page.getByTestId("plan-request-status")).toHaveText("Waiting for Bizora");
  await expect(page.getByTestId("plan-request")).toContainText(/Your request R-\d+/);

  await page.getByRole("button", { name: "Cancel this request" }).click();
  await expect(page.getByTestId("ask-upgrade")).toBeVisible();
});
