import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import postgres from "postgres";

// Cooperatives CO6 (ADR-141): Tunde the collector has ₦8,000 of checked cash and ₦2,000 still to check. He hands
// ₦9,000 to the treasurer, and ₦1,000 more with no network. Bola checks the last contribution, confirms the first
// hand-over and rejects the second. Then Bola pays the treasurer's cash into the bank and Nkechi confirms it. Who holds
// the money adds up at every step.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));
const phone = { viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" };

async function person(browser: Browser, name: string) {
  const context = await browser.newContext(phone);
  const email = `${name.toLowerCase()}-${Date.now()}@handovers.test`;
  const registered = await context.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: name, intent: "groups", acceptTerms: true } });
  expect(registered.ok()).toBe(true);
  return { context, email };
}

async function joinAs(owner: BrowserContext, group: string, someone: BrowserContext, role: string) {
  const invite = (await (await owner.request.post(`/api/v1/groups/${group}/officers/invites`, { data: { role } })).json()).data;
  expect((await someone.request.post("/api/v1/space-invites/accept", { data: { token: invite.token } })).ok()).toBe(true);
}

test("a collector hands cash to the treasurer, one with no network; each is confirmed or rejected by someone else", async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await person(browser, "Nkechi");
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${owner.email}`;
  } finally {
    await sql.end();
  }
  const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(-7), payoutOrder: "fixed" };
  const group = (await (await owner.context.request.post("/api/v1/groups", { data: { name: "Oja ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;
  await owner.context.request.post(`/api/v1/groups/${group}/members/import`, { data: { text: "Ada Obi\nMusa Bello\nKemi Ade", joinedOn: lagosDay(-7) } });
  const members = (await (await owner.context.request.get(`/api/v1/groups/${group}/members`)).json()).data.items as { id: string; name: string }[];
  const tunde = await person(browser, "Tunde");
  const bola = await person(browser, "Bola");
  await joinAs(owner.context, group, tunde.context, "collector");
  await joinAs(owner.context, group, bola.context, "treasurer");

  // Tunde collected ₦5,000 and ₦3,000 (checked) and ₦2,000 (not yet).
  const collect = async (name: string, naira: number, check: boolean) => {
    const memberId = members.find((member) => member.name === name)!.id;
    const made = await tunde.context.request.post(`/api/v1/groups/${group}/collections`, { data: { id: randomUUID(), memberId, amountMinor: String(naira * 100), method: "cash", receivedOn: lagosDay() } });
    const collection = (await made.json()).data.collection;
    if (check) expect((await bola.context.request.post(`/api/v1/groups/${group}/collections/${collection.id}/verify`, { data: {} })).ok()).toBe(true);
  };
  await collect("Ada Obi", 5000, true);
  await collect("Musa Bello", 3000, true);
  await collect("Kemi Ade", 2000, false);

  // Tunde hands ₦9,000 to the treasurer: more than checked, but within what he holds by the records.
  const collector = await tunde.context.newPage();
  await collector.goto(`/me/groups/${group}`);
  await collector.getByTestId("hand-over").click();
  await expect(collector.getByText("The records say you hold ₦10,000.00.")).toBeVisible();
  await expect(collector.getByLabel("To", { exact: true })).toHaveValue("treasurer");
  await collector.getByLabel("Amount (NGN)").fill("10,500");
  await collector.getByRole("button", { name: "Record the hand-over" }).click();
  await expect(collector.getByText("That is more than the records say you hold (₦10,000.00).")).toBeVisible();
  await collector.getByLabel("Amount (NGN)").fill("9,000");
  await collector.getByLabel("Reference").fill("Evening count");
  await collector.getByRole("button", { name: "Record the hand-over" }).click();
  await expect(collector.getByTestId("handover-done")).toContainText("₦9,000.00 to the treasurer recorded.");
  await expect(collector.getByText("The records say you hold ₦1,000.00.")).toBeVisible();

  // The network drops: ₦1,000 more is kept on the phone, then sends itself.
  await tunde.context.setOffline(true);
  await collector.getByLabel("Amount (NGN)").fill("1000");
  await collector.getByRole("button", { name: "Record the hand-over" }).click();
  await expect(collector.getByTestId("handover-done")).toContainText("₦1,000.00 to the treasurer kept on this phone.");
  await tunde.context.setOffline(false);
  await collector.goto(`/me/groups/${group}/handovers?mine=1`);
  await expect(collector.getByTestId("handover")).toHaveCount(2, { timeout: 30_000 });
  await expect(collector.getByTestId("handovers-waiting")).toHaveCount(0);
  // Tunde sees only himself: he holds nothing more by the records.
  await expect(collector.getByTestId("holding")).toHaveCount(1);
  await expect(collector.getByTestId("holding")).toContainText("Holds ₦0.00");
  expect(await collector.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // Bola is told, confirms the ₦9,000 and rejects the ₦1,000.
  const treasurer = await bola.context.newPage();
  await treasurer.goto("/me");
  await expect(treasurer.getByTestId("me-notifications")).toContainText("Tunde recorded a hand-over for you to confirm.");
  await treasurer.goto(`/me/groups/${group}`);
  await expect(treasurer.getByTestId("handovers-to-confirm")).toContainText("Hand-overs to confirm: ₦10,000.00");
  await treasurer.getByTestId("handovers-to-confirm").click();
  const list = treasurer.getByTestId("handover");
  await expect(list).toHaveCount(2);
  const nine = list.filter({ hasText: "₦9,000.00" });
  await expect(nine).toContainText("Tunde to the treasurer");
  await expect(nine).toContainText("Evening count");
  // Only ₦8,000 of Tunde's money was checked: Kemi's ₦2,000 is verified first.
  await expect(treasurer.getByTestId("holding").filter({ hasText: "Tunde" })).toContainText("₦2,000.00 still to check");
  await nine.getByRole("button", { name: "Confirm" }).click();
  await expect(treasurer.getByText("The checked money doesn't cover this hand-over yet.")).toBeVisible();
  await treasurer.goto(`/me/groups/${group}/collections?status=reported`);
  await treasurer.getByTestId("collection").filter({ hasText: "Kemi Ade" }).getByRole("button", { name: "Verify" }).click();
  await expect(treasurer.getByText("₦2,000.00 from Kemi Ade verified.")).toBeVisible();
  await treasurer.goto(`/me/groups/${group}/handovers?status=reported`);
  await list.filter({ hasText: "₦9,000.00" }).getByRole("button", { name: "Confirm" }).click();
  await expect(treasurer.getByText("₦9,000.00 from Tunde confirmed.")).toBeVisible();
  const one = treasurer.getByTestId("handover").filter({ hasText: "₦1,000.00" });
  await one.getByRole("button", { name: "Reject" }).click();
  await one.getByLabel("Why reject it?").fill("Only ₦9,000 was counted");
  await one.getByRole("button", { name: "Reject it" }).click();
  await expect(treasurer.getByText("₦1,000.00 from Tunde rejected.")).toBeVisible();

  // Who holds the money: Tunde ₦1,000, the treasurer ₦9,000.
  const holdings = treasurer.getByTestId("holding");
  await expect(holdings.filter({ hasText: "Tunde" })).toContainText("Holds ₦1,000.00");
  await expect(holdings.filter({ hasText: "Treasurer's cash" })).toContainText("Holds ₦9,000.00");

  // Bola pays the treasurer's cash into the bank; Nkechi confirms it.
  await treasurer.getByTestId("record-handover").click();
  await expect(treasurer.getByLabel("To", { exact: true })).toHaveValue("bank");
  await treasurer.getByLabel("Amount (NGN)").fill("9000");
  await treasurer.getByRole("button", { name: "Record the hand-over" }).click();
  await expect(treasurer.getByTestId("handover-done")).toContainText("₦9,000.00 to the group's bank account recorded.");
  const chair = await owner.context.newPage();
  await chair.goto(`/me/groups/${group}/handovers`);
  const deposit = chair.getByTestId("handover").filter({ hasText: "Treasurer's cash to the group's bank account" });
  await deposit.getByRole("button", { name: "Confirm" }).click();
  await expect(chair.getByText("₦9,000.00 from the treasurer's cash confirmed.")).toBeVisible();

  await chair.goto(`/me/groups/${group}`);
  const numbers = chair.getByTestId("group-numbers");
  await expect(numbers.locator('[data-number="available"]')).toContainText("₦9,000.00 in the bank, ₦1,000.00 with collectors");

  // Tunde is told about the rejection, which opens the rejected list.
  await collector.goto("/me");
  await expect(collector.getByTestId("me-notifications")).toContainText("Bola rejected a hand-over you recorded: Only ₦9,000 was counted");
});
