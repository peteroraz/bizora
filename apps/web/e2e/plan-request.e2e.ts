import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { shop, signIn } from "./voice-helpers";

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

// ADR-087/088/097: the owner sees their plan in Settings › Plan, picks a plan and a length, sees the price, and asks.
test("an owner sees the price for the plan and length they pick before asking", async ({ page, request }) => {
  // Prices are set in the Admin portal, which this suite does not run: put one in directly.
  const sql = postgres(databaseUrl, { max: 1 });
  await sql`INSERT INTO plan_prices (plan_code, months, currency, price_minor) VALUES ('growth', 3, 'NGN', 4500000) ON CONFLICT (plan_code, months, currency) DO UPDATE SET price_minor = 4500000`;
  await sql.end();

  const owner = await shop(request);
  await signIn(page, owner.email);
  await page.goto("/app/settings?tab=plan");
  // The e2e server gives new shops the unlimited plan so other tests are not stopped by Free's numbers.
  await expect(page.getByTestId("plan-name")).toHaveText("Unlimited (internal)");
  await expect(page.getByTestId("plan-limit-max_branches")).toContainText(/\d+ of \d+/);

  await page.getByTestId("ask-upgrade").click();
  await page.getByRole("radio", { name: /^Growth/ }).check();
  await page.getByTestId("plan-lengths").getByRole("radio", { name: /3 months/ }).check();
  await expect(page.getByTestId("plan-lengths")).toContainText("₦45,000");
  await expect(page.getByTestId("plan-price")).toContainText("Growth, 3 months: ₦45,000");
  await page.getByLabel("Anything Bukzora should know? (optional)").fill("A second shop at Computer Village from January.");
  const sent = page.waitForResponse((response) => response.url().endsWith("/api/v1/plan/request") && response.request().method() === "POST");
  await page.getByTestId("send-plan-request").click();
  expect((await sent).status()).toBe(201);
  await expect(page.getByTestId("plan-request-status")).toHaveText("Waiting for Bukzora's offer");
  await expect(page.getByTestId("plan-request")).toContainText(/Your request R-\d+/);
  await expect(page.getByTestId("plan-request")).toContainText("Growth, 3 months, at ₦45,000");

  await page.getByRole("button", { name: "Cancel this request" }).click();
  await expect(page.getByTestId("ask-upgrade")).toBeVisible();
});
