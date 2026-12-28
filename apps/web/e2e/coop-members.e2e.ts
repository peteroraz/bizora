import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

// Cooperatives CO2 (ADR-132): the owner starts a group and invites a treasurer, who joins through the link with a new
// account; the owner pastes the WhatsApp list, adds a member by hand, marks one as left and keeps a next of kin.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" });

async function signUp(page: Page, name: string, email: string) {
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("LocalOnly!Passw0rd");
  await page.getByLabel("Confirm password", { exact: true }).fill("LocalOnly!Passw0rd");
  await page.getByRole("checkbox", { name: /I agree to the Terms of use/ }).check();
  await page.getByRole("button", { name: "Create my account" }).click();
}

test("Mama Nkechi invites her treasurer, pastes the member list, and keeps the register", async ({ page, browser }) => {
  const stamp = Date.now();
  const owner = `nkechi-${stamp}@groups.test`;
  await page.goto("/register?start=groups");
  await signUp(page, "Nkechi Obi", owner);
  await expect(page).toHaveURL(/\/me\/groups$/);
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql`INSERT INTO user_features (user_id, feature, enabled, reason) SELECT id, 'cooperatives', true, 'pilot' FROM users WHERE email = ${owner}`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await page.getByRole("link", { name: "Start a group" }).first().click();
  await page.getByTestId("group-labels").getByRole("button", { name: /^Ajo/ }).click();
  await page.getByLabel("Name of the group").fill("Line 4 Friday ajo");
  await page.getByLabel("Contribution each round (NGN)").fill("5,000");
  await page.getByRole("button", { name: "Start the group" }).click();

  // Officers first: a treasurer's link, sent on WhatsApp.
  await expect(page.getByTestId("officers-not-ready")).toBeVisible();
  await page.getByLabel("Their role").selectOption("treasurer");
  await page.getByRole("button", { name: "Make an invite link" }).click();
  const linkBox = page.getByTestId("officer-link");
  await expect(linkBox).toContainText("Invite link for a Treasurer");
  const url = (await linkBox.locator("p.font-mono").textContent())!.trim();
  expect(url).toMatch(/\/join\?token=/);
  await expect(linkBox.getByRole("link", { name: "Send on WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=.*Line%204%20Friday%20ajo/);
  await expect(page.getByTestId("open-invites")).toContainText("Treasurer");

  // Bola opens the link on her own phone, makes an account and joins.
  const bolaContext = await browser.newContext({ viewport: { width: 360, height: 780 }, timezoneId: "Africa/Lagos" });
  const bola = await bolaContext.newPage();
  await bola.goto(url);
  await expect(bola.getByRole("heading", { name: "Join Line 4 Friday ajo" })).toBeVisible();
  await expect(bola.getByTestId("join")).toContainText("Nkechi Obi invited you as Treasurer.");
  await bola.getByRole("link", { name: "Create an account" }).click();
  await signUp(bola, "Bola Ade", `bola-${stamp}@groups.test`);
  await expect(bola).toHaveURL(/\/join\?token=/);
  await bola.getByRole("button", { name: "Join" }).click();
  await expect(bola.getByRole("heading", { name: "Line 4 Friday ajo" })).toBeVisible();
  await expect(bola.getByTestId("group-needs-officer")).toHaveCount(0);
  await bolaContext.close();

  await page.reload();
  await expect(page.getByTestId("officers-not-ready")).toHaveCount(0);
  await expect(page.getByTestId("officer-list")).toContainText("Bola Ade");

  // The member list from WhatsApp: three read, one bad phone reported and not added.
  await page.getByRole("link", { name: "Back to Line 4 Friday ajo" }).click();
  await page.getByTestId("group-members-link").click();
  await page.getByLabel("The list").fill("1. Ada Obi 0803 123 4567\n2. Musa Bello 0805 222 3344\n3. Kunle 0803\n4. Ijeoma Okeke");
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByTestId("paste-preview")).toContainText("Bukzora read 3 members:");
  await expect(page.getByTestId("paste-problems")).toContainText("Line 3: the phone isn't a real number.");
  await page.getByRole("button", { name: "Add 3 members" }).click();
  await expect(page.getByText("3 members added.")).toBeVisible();
  const list = page.getByTestId("member-list");
  await expect(list).toContainText("No. 1 Ada Obi");
  await expect(list).toContainText("0803 123 4567");
  await expect(list).toContainText("No. 3 Ijeoma Okeke");
  // Pasted again (the network dropped, say): nobody is added twice.
  await page.getByLabel("The list").fill("1. Ada Obi 0803 123 4567\n2. Musa Bello 0805 222 3344");
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByTestId("paste-problems")).toContainText("Line 1: already in the group.");
  await expect(page.getByTestId("paste-preview")).toContainText("No members read from the list.");

  // Kunle by hand, with his right number.
  await page.getByLabel("Name", { exact: true }).fill("Kunle Ade");
  await page.getByLabel("Phone", { exact: true }).fill("0803 765 4321");
  await page.getByRole("button", { name: "Add the member" }).click();
  await expect(page.getByText("Kunle Ade added as No. 4.")).toBeVisible();
  await expect(page.getByTestId("member-plan")).toContainText("4 members of the 20 this plan allows");
  await page.getByLabel("Find a member").fill("0805222");
  await expect(list).toContainText("Musa Bello");
  await expect(list).not.toContainText("Ada Obi");

  // Musa leaves: his place stays in the register.
  await list.getByRole("link", { name: /Musa Bello/ }).click();
  await page.getByRole("button", { name: "Mark as left" }).click();
  await expect(page.getByTestId("member-status")).toHaveText("Left");
  await page.getByRole("link", { name: "Back to members" }).click();
  await expect(page.getByRole("button", { name: "Left (1)" })).toBeVisible();

  // Next of kin, once the owner keeps it.
  await page.getByRole("link", { name: "Back to Line 4 Friday ajo" }).click();
  await page.getByRole("link", { name: "Change the details" }).click();
  await page.getByRole("checkbox", { name: "Keep members' next of kin" }).check();
  await page.getByRole("button", { name: "Save details" }).click();
  await page.getByTestId("group-members-link").click();
  await page.getByTestId("member-list").getByRole("link", { name: /Ada Obi/ }).click();
  await page.getByLabel("Their name").fill("Chidi Obi");
  await page.getByLabel("Relationship").fill("Husband");
  await page.getByRole("button", { name: "Save next of kin" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
