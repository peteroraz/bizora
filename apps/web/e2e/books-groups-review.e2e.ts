import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Fixes from the review of My Books and groups (ADR-133) that need the real database: the same record or member sent
// twice at the same moment, as a phone retrying on a weak network does. Each is saved once and both answers succeed.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";
const lagosDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());

test("the same record, correction or member sent twice at once is saved once, and both answers succeed", async ({ request }) => {
  const email = `review-${Date.now()}@books.test`;
  await request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Ada Review", intent: "my_books", acceptTerms: true } });
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, f, true, 'pilot' FROM users, unnest(array['my_books','cooperatives']) f WHERE email = ${email}`;
    const book = (await (await request.post("/api/v1/books", { data: { name: "Shop money", type: "other", currency: "NGN" } })).json()).data.book.id;

    const record = { id: crypto.randomUUID(), kind: "out", amountMinor: "250000", occurredAt: new Date().toISOString(), note: "Fuel" };
    const sent = await Promise.all([0, 1, 2].map(() => request.post(`/api/v1/books/${book}/entries`, { data: record })));
    expect(sent.map((response) => response.status())).toEqual([201, 201, 201]);
    expect((await sql`SELECT count(*)::int AS n FROM book_entries WHERE id = ${record.id}`)[0]!.n).toBe(1);

    const correction = { id: crypto.randomUUID(), reason: "Wrong amount", replacement: { ...record, id: crypto.randomUUID(), amountMinor: "200000" } };
    const corrected = await Promise.all([0, 1].map(() => request.post(`/api/v1/books/${book}/entries/${record.id}/correct`, { data: correction })));
    expect(corrected.map((response) => response.status())).toEqual([200, 200]);
    expect((await sql`SELECT count(*)::int AS n FROM book_entries WHERE reverses_entry_id = ${record.id}`)[0]!.n).toBe(1);
    const totals = (await (await request.get(`/api/v1/books/${book}`)).json()).data.totals;
    expect(totals.moneyOut).toBe("200000");

    const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(), payoutOrder: "fixed" };
    const group = (await (await request.post("/api/v1/groups", { data: { name: "Line 4 ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;
    const member = { id: crypto.randomUUID(), name: "Ada Obi", phone: "0803 123 4567" };
    const added = await Promise.all([0, 1, 2].map(() => request.post(`/api/v1/groups/${group}/members`, { data: member })));
    expect(added.map((response) => response.status())).toEqual([201, 201, 201]);
    const members = (await (await request.get(`/api/v1/groups/${group}/members`)).json()).data.items;
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ memberNo: 1, phone: "+2348031234567" });
  } finally {
    await sql.end();
  }
});

test.describe("with no network", () => {
  test.use({ viewport: { width: 360, height: 780 }, serviceWorkers: "block" });

  test("group screens say there's no network and try again, instead of 'not yours' or 'no groups'", async ({ page }) => {
    const email = `review-offline-${Date.now()}@groups.test`;
    await page.request.post("/api/v1/auth/register", { data: { email, password: "LocalOnly!Passw0rd", displayName: "Nkechi Obi", intent: "groups", acceptTerms: true } });
    const sql = postgres(databaseUrl, { max: 1 });
    try {
      await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${email}`;
    } finally {
      await sql.end();
    }
    const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(), payoutOrder: "fixed" };
    const group = (await (await page.request.post("/api/v1/groups", { data: { name: "Line 4 ajo", label: "ajo", currency: "NGN", rules } })).json()).data.group.id;
    let down = true;
    await page.route(/\/api\/v1\/groups/, (route) => (down ? route.abort() : route.continue()));
    await page.goto(`/me/groups/${group}/members`);
    await expect(page.getByTestId("group-offline")).toContainText("No network");
    down = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("h1", { hasText: "Members" })).toBeVisible();
    down = true;
    await page.goto("/me/groups");
    await expect(page.getByTestId("group-offline")).toBeVisible();
    await expect(page.getByText("No groups yet")).toHaveCount(0);
  });
});
