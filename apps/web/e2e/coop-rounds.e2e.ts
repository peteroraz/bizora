import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Cooperatives CO3 (ADR-134): an ajo that started three weeks ago. The WhatsApp list is pasted with its join day,
// the rounds so far and the next one show, a round shows what each member owes, and who is behind has a call link.
// Then the rules move to the group's own dates.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

test.use({ viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" });

test("Mama Nkechi sees her ajo's rounds, what each member owes, and who is behind", async ({ page }) => {
  const email = `rounds-${Date.now()}@groups.test`;
  await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Nkechi Obi", intent: "groups", acceptTerms: true } });
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${email}`;
  } finally {
    await sql.end();
  }
  const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(-21), payoutOrder: "fixed" };
  const group = (await (await page.request.post("/api/v1/groups", { data: { name: "Line 4 ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;

  // The list joins from the first round, which the form already shows.
  await page.goto(`/me/groups/${group}/members`);
  await expect(page.getByLabel("They joined on")).toHaveValue(lagosDay(-21));
  await page.getByLabel("The list").fill("1. Ada Obi 0803 123 4567\n2. Musa Bello 0805 222 3344");
  await page.getByRole("button", { name: "Check the list" }).click();
  await page.getByRole("button", { name: "Add 2 members" }).click();
  await expect(page.getByText("2 members added.")).toBeVisible();

  await page.goto(`/me/groups/${group}`);
  const card = page.getByTestId("group-rounds");
  await expect(card).toContainText("Next: round 5 on");
  await expect(card).toContainText("₦30,000.00 owed by 2 members");
  await card.click();

  await expect(page.getByTestId("rounds-coming")).toContainText("Round 5");
  await expect(page.getByTestId("rounds-coming")).toContainText("₦10,000.00");
  const made = page.getByTestId("rounds-made");
  await expect(made.getByRole("link")).toHaveCount(4);
  await expect(made.getByRole("link").first()).toContainText("Round 4");
  await expect(made.getByRole("link").first()).toContainText("Today");
  await expect(made.getByRole("link").first()).toContainText("2 members owe");
  await made.getByRole("link", { name: /Round 3/ }).click();
  await expect(page.getByTestId("round-facts")).toContainText("₦10,000.00");
  await expect(page.getByTestId("round-members")).toContainText("No. 1 Ada Obi");
  await expect(page.getByTestId("round-members")).toContainText("₦5,000.00");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  await page.getByRole("link", { name: "Back to rounds" }).click();
  await page.getByTestId("rounds-arrears").click();
  await expect(page.getByTestId("arrears-total")).toContainText("₦30,000.00 owed for past rounds, by 2 members.");
  const ada = page.getByTestId("arrears-list").getByRole("listitem").first();
  await expect(ada).toContainText("Ada Obi");
  await expect(ada).toContainText("3 rounds");
  await expect(ada.getByRole("link", { name: "Call 0803 123 4567" })).toHaveAttribute("href", "tel:+2348031234567");
  await ada.getByRole("link", { name: /Ada Obi/ }).click();
  await expect(page.getByTestId("member-rounds")).toContainText("₦20,000.00");
  // Still to pay: expected so far, today's round too, less what was verified (nothing yet).
  await expect(page.getByTestId("member-numbers").locator('[data-number="outstanding"]')).toContainText("₦20,000.00");
  await expect(page.getByTestId("member-rounds")).toContainText("Next: round 5");

  // From next week, the market days the group agreed.
  await page.goto(`/me/groups/${group}/rules`);
  await page.getByLabel("New rules start on").fill(lagosDay(7));
  await page.getByLabel("How often").selectOption("custom");
  await page.getByLabel("Round date 1").fill(lagosDay(10));
  await page.getByRole("button", { name: "Add another date" }).click();
  await page.getByLabel("Round date 2").fill(lagosDay(17));
  await page.getByRole("button", { name: "Save the new rules" }).click();
  await expect(page.getByTestId("group-rules-upcoming")).toContainText("₦5,000.00 on the group's own dates.");
  await page.getByTestId("group-rounds").click();
  // Round 5 moves from next week to the first market day.
  const coming = page.getByTestId("rounds-coming");
  await expect(coming).toContainText("Round 5");
  await expect(coming.getByRole("listitem")).toHaveCount(2);
});
