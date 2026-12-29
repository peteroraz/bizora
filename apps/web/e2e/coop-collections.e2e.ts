import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import postgres from "postgres";

// Cooperatives CO5 (ADR-136): Tunde the collector records two contributions, one with no network that sends itself
// when the network is back. Bola the treasurer checks them: verifies one, rejects the other with a reason. Only the
// verified money counts in the group's five numbers.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));
const phone = { viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" };

async function person(browser: Browser, name: string, intent = "groups") {
  const context = await browser.newContext(phone);
  const email = `${name.toLowerCase()}-${Date.now()}@collections.test`;
  const registered = await context.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: name, intent, acceptTerms: true } });
  expect(registered.ok()).toBe(true);
  return { context, email };
}

async function joinAs(owner: BrowserContext, group: string, someone: BrowserContext, role: string) {
  const invite = (await (await owner.request.post(`/api/v1/groups/${group}/officers/invites`, { data: { role } })).json()).data;
  expect((await someone.request.post("/api/v1/space-invites/accept", { data: { token: invite.token } })).ok()).toBe(true);
}

test("a collector records contributions, one with no network, and the treasurer checks them", async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, "Nkechi");
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${owner.email}`;
  } finally {
    await sql.end();
  }
  const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(-7), payoutOrder: "fixed" };
  const group = (await (await owner.context.request.post("/api/v1/groups", { data: { name: "Line 4 ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;
  await owner.context.request.post(`/api/v1/groups/${group}/members/import`, { data: { text: "Ada Obi 0803 123 4567\nMusa Bello", joinedOn: lagosDay(-7) } });
  const tunde = await person(browser, "Tunde");
  const bola = await person(browser, "Bola");
  await joinAs(owner.context, group, tunde.context, "collector");
  await joinAs(owner.context, group, bola.context, "treasurer");

  // Tunde records Ada's ₦5,000 in cash.
  const collector = await tunde.context.newPage();
  await collector.goto(`/me/groups/${group}`);
  await collector.getByTestId("record-contribution").click();
  await collector.getByLabel("Member").selectOption({ label: "No. 1 Ada Obi" });
  await expect(collector.getByText("Their round: ₦5,000.00")).toBeVisible();
  await collector.getByLabel("Amount (NGN)").fill("5,000");
  await expect(collector.getByLabel("Where the money is now")).toHaveValue("collector");
  await collector.getByRole("button", { name: "Record it" }).click();
  await expect(collector.getByTestId("collection-done")).toContainText("₦5,000.00 from No. 1 Ada Obi recorded.");

  // Then the network drops: Musa's ₦3,000 is kept on the phone.
  await tunde.context.setOffline(true);
  await collector.getByLabel("Member").selectOption({ label: "No. 2 Musa Bello" });
  await collector.getByLabel("Amount (NGN)").fill("3000");
  await collector.getByRole("button", { name: "Record it" }).click();
  await expect(collector.getByTestId("collection-done")).toContainText("₦3,000.00 from No. 2 Musa Bello kept on this phone.");
  await tunde.context.setOffline(false);
  // It sends itself once the network is back.
  await collector.goto(`/me/groups/${group}/collections?mine=1`);
  await expect(collector.getByTestId("collection")).toHaveCount(2, { timeout: 30_000 });
  await expect(collector.getByTestId("collections-waiting")).toHaveCount(0);
  expect(await collector.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // Bola checks them: Ada's verified, Musa's rejected.
  const treasurer = await bola.context.newPage();
  await treasurer.goto(`/me/groups/${group}`);
  await expect(treasurer.getByTestId("to-check")).toContainText("To check: ₦8,000.00");
  await treasurer.getByTestId("to-check").click();
  const list = treasurer.getByTestId("collection");
  await expect(list).toHaveCount(2);
  const ada = list.filter({ hasText: "Ada Obi" });
  await expect(ada).toContainText("Recorded by Tunde");
  await ada.getByRole("button", { name: "Verify" }).click();
  await expect(treasurer.getByText("₦5,000.00 from Ada Obi verified.")).toBeVisible();
  const musa = treasurer.getByTestId("collection").filter({ hasText: "Musa Bello" });
  await musa.getByRole("button", { name: "Reject" }).click();
  await musa.getByLabel("Why reject it?").fill("Musa paid by transfer, not cash");
  await musa.getByRole("button", { name: "Reject it" }).click();
  await expect(treasurer.getByText("₦3,000.00 from Musa Bello rejected.")).toBeVisible();

  // Only the verified money counts.
  await treasurer.goto(`/me/groups/${group}`);
  const numbers = treasurer.getByTestId("group-numbers");
  await expect(numbers.locator('[data-number="verified"]')).toContainText("₦5,000.00");
  await expect(numbers.locator('[data-number="reported"]')).toContainText("₦0.00");
  await expect(numbers.locator('[data-number="available"]')).toContainText("₦5,000.00 with collectors");
  await expect(numbers.locator('[data-number="expected"]')).toContainText("₦20,000.00");
  await expect(numbers.locator('[data-number="outstanding"]')).toContainText("₦15,000.00");

  // Tunde is told about the rejection, which opens the rejected list.
  await collector.goto("/me");
  await expect(collector.getByTestId("me-notifications")).toContainText("Bola rejected a contribution you recorded for Musa Bello: Musa paid by transfer, not cash");
  await collector.getByTestId("me-notifications").getByRole("link").first().click();
  await expect(collector).toHaveURL(/status=rejected/);
  await expect(collector.getByTestId("collection")).toContainText("Musa paid by transfer, not cash");
});
