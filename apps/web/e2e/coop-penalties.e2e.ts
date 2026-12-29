import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import postgres from "postgres";

// Cooperatives, penalties as charges (ADR-137): last week's round wasn't paid by the end of its day of grace. Bola the
// treasurer adds the penalties; Tunde the collector records Musa's ₦500 for his penalty, and Bola checks it; Bola
// waives Ada's with a reason. Nothing is added by itself.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));
const phone = { viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" };

async function person(browser: Browser, name: string) {
  const context = await browser.newContext(phone);
  const email = `${name.toLowerCase()}-${Date.now()}@penalties.test`;
  const registered = await context.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: name, intent: "groups", acceptTerms: true } });
  expect(registered.ok()).toBe(true);
  return { context, email };
}

async function joinAs(owner: BrowserContext, group: string, someone: BrowserContext, role: string) {
  const invite = (await (await owner.request.post(`/api/v1/groups/${group}/officers/invites`, { data: { role } })).json()).data;
  expect((await someone.request.post("/api/v1/space-invites/accept", { data: { token: invite.token } })).ok()).toBe(true);
}

test("the treasurer adds penalties for a late round, one is paid, and one is waived", async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, "Nkechi");
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${owner.email}`;
  } finally {
    await sql.end();
  }
  const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(-7), payoutOrder: "fixed", penalty: { amountMinor: "50000", graceDays: 1 } };
  const group = (await (await owner.context.request.post("/api/v1/groups", { data: { name: "Late ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;
  await owner.context.request.post(`/api/v1/groups/${group}/members/import`, { data: { text: "Ada Obi\nMusa Bello", joinedOn: lagosDay(-7) } });
  const tunde = await person(browser, "Tunde");
  const bola = await person(browser, "Bola");
  await joinAs(owner.context, group, tunde.context, "collector");
  await joinAs(owner.context, group, bola.context, "treasurer");

  // Nobody paid last week's round: Bola sees two penalties to add, and adds them.
  const treasurer = await bola.context.newPage();
  await treasurer.goto(`/me/groups/${group}`);
  await expect(treasurer.getByTestId("group-penalties")).toContainText("Penalties: ₦0.00 owed, 2 to add");
  await treasurer.getByTestId("group-penalties").click();
  await expect(treasurer.getByTestId("penalty-rules")).toContainText("₦500.00 for a round not paid within 1 day");
  await expect(treasurer.getByTestId("penalty-late")).toHaveCount(2);
  await expect(treasurer.getByTestId("penalty-late").first()).toContainText("Round 1");
  await treasurer.getByTestId("penalty-add-all").click();
  await expect(treasurer.getByText("2 penalties added: ₦1,000.00.")).toBeVisible();
  await treasurer.getByRole("button", { name: /^Owed/ }).click();
  await expect(treasurer.getByTestId("penalty")).toHaveCount(2);
  expect(await treasurer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // Tunde records Musa's ₦500 for his penalty.
  const collector = await tunde.context.newPage();
  await collector.goto(`/me/groups/${group}/collections/new`);
  await collector.getByLabel("Member").selectOption({ label: "No. 2 Musa Bello" });
  await collector.getByLabel("Their penalty (₦500.00 owed)").check();
  await collector.getByLabel("Amount (NGN)").fill("500");
  await collector.getByRole("button", { name: "Record it" }).click();
  await expect(collector.getByTestId("collection-done")).toContainText("₦500.00 from No. 2 Musa Bello recorded.");

  // Bola checks it: the penalty is paid, and the round is still owed.
  await treasurer.goto(`/me/groups/${group}/collections?status=reported`);
  const money = treasurer.getByTestId("collection").filter({ hasText: "Musa Bello" });
  await expect(money).toContainText("For the penalty");
  await money.getByRole("button", { name: "Verify" }).click();
  await expect(treasurer.getByText("₦500.00 from Musa Bello verified.")).toBeVisible();
  await treasurer.goto(`/me/groups/${group}/penalties?tab=paid`);
  await expect(treasurer.getByTestId("penalty")).toHaveCount(1);
  await expect(treasurer.getByTestId("penalty")).toContainText("Musa Bello");

  // Bola waives Ada's, with a reason.
  await treasurer.getByRole("button", { name: /^Owed/ }).click();
  const ada = treasurer.getByTestId("penalty").filter({ hasText: "Ada Obi" });
  await ada.getByRole("button", { name: "Waive" }).click();
  await ada.getByLabel("Why waive it?").fill("She was in hospital");
  await ada.getByRole("button", { name: "Waive it" }).click();
  await expect(treasurer.getByText("₦500.00 of Ada Obi's penalty waived.")).toBeVisible();
  await treasurer.getByRole("button", { name: /^Waived/ }).click();
  await expect(treasurer.getByTestId("penalty")).toContainText("waive: She was in hospital");

  // Nothing is owed now, and the five numbers still count contributions only.
  await treasurer.goto(`/me/groups/${group}`);
  await expect(treasurer.getByTestId("group-penalties")).toHaveText("Penalties");
  const numbers = treasurer.getByTestId("group-numbers");
  await expect(numbers.locator('[data-number="expected"]')).toContainText("₦20,000.00");
  await expect(numbers.locator('[data-number="outstanding"]')).toContainText("₦20,000.00");
});
