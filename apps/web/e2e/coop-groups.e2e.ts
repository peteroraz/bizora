import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Cooperatives CO1 (ADR-131): sign up through the groups link, start an ajo with its rules, change the rules from a
// later date, and change the details.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

test.use({ viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" });

test("Mama Nkechi starts her Friday ajo, sets its rules, and changes them from next week", async ({ page }) => {
  const email = `nkechi-${Date.now()}@groups.test`;
  await page.goto("/register?start=groups");
  await expect(page.getByRole("heading", { name: "Run your group on Bukzora" })).toBeVisible();
  await page.getByLabel("Your name").fill("Nkechi Obi");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("LocalOnly!Passw0rd");
  await page.getByLabel("Confirm password", { exact: true }).fill("LocalOnly!Passw0rd");
  await page.getByRole("checkbox", { name: /I agree to the Terms of use/ }).check();
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page).toHaveURL(/\/me\/groups$/);
  // Not in the pilot yet: told so, and no Start a group.
  await expect(page.getByText("Groups are in a pilot")).toBeVisible();

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  await page.reload();
  // The switcher fits a small phone: My groups named, My books an icon.
  await expect(page.getByTestId("me-groups-link")).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.getByRole("link", { name: "Start a group" }).first().click();
  await page.getByTestId("group-labels").getByRole("button", { name: /^Ajo/ }).click();
  await expect(page.getByRole("heading", { name: "Start a group: Ajo" })).toBeVisible();
  await page.getByLabel("Name of the group").fill("Balogun Friday ajo");
  await page.getByLabel("Contribution each round (NGN)").fill("5,000");
  await expect(page.getByLabel("How often")).toHaveValue("weekly");
  await page.getByLabel("Penalty for a missed payment").fill("500");
  await page.getByLabel("Days of grace before the penalty").fill("2");
  await page.getByLabel("Payouts").selectOption("2");
  await page.getByLabel("Other rules").fill("Pay by Friday 6pm.");
  await page.getByLabel("Area, market or workplace").fill("Balogun market, Line 4");
  await page.getByRole("button", { name: "Start the group" }).click();
  // Straight to inviting the second officer (ADR-132), then back to the group.
  await expect(page.getByTestId("officers-not-ready")).toContainText("Group started. Now invite your second officer");
  await page.getByRole("link", { name: "Back to Balogun Friday ajo" }).click();

  await expect(page.getByRole("heading", { name: "Balogun Friday ajo" })).toBeVisible();
  await expect(page.getByTestId("group-needs-officer")).toContainText("Add a treasurer or chairman");
  const now = page.getByTestId("group-rules-now");
  await expect(now).toContainText("₦5,000.00 every week.");
  await expect(now).toContainText("The group's first round:");
  await expect(now).toContainText("Payout order: a fixed list agreed by members.");
  await expect(now).toContainText("One member collects each round.");
  await expect(now).toContainText("Missed payment: ₦500.00 penalty after 2 days of grace.");
  await expect(now).toContainText("Payouts need two officers to approve.");
  await expect(now).toContainText("Other rules: Pay by Friday 6pm.");
  await expect(page.getByText("Balogun market, Line 4")).toBeVisible();

  // From next week, ₦6,000: today's rules stay, the change waits for its date.
  await page.getByRole("link", { name: "Change the rules" }).click();
  await page.getByLabel("New rules start on").fill(lagosDay(7));
  await page.getByLabel("Contribution each round (NGN)").fill("6,000");
  await page.getByRole("button", { name: "Save the new rules" }).click();
  await expect(page.getByTestId("group-rules-now")).toContainText("₦5,000.00 every week");
  await expect(page.getByTestId("group-rules-upcoming")).toContainText("₦6,000.00 every week");
  await page.getByText("All rule versions (2)").click();

  await page.getByRole("link", { name: "Change the details" }).click();
  await page.getByLabel("What the group is for").fill("Friday contributions for Line 4 traders");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Friday contributions for Line 4 traders")).toBeVisible();

  await page.getByRole("link", { name: "Back to my groups" }).click();
  await expect(page.getByTestId("groups-list")).toContainText("Balogun Friday ajo");
  await expect(page.getByTestId("groups-list")).toContainText("Ajo · Rotating");
  await expect(page.getByTestId("groups-list")).toContainText("Owner");
});
