import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { password, shop, signIn } from "./voice-helpers";

// ADR-126: an important action asks "Confirm it's you" once the sign-in is more than 2 minutes old, and goes ahead
// once the person confirms.

test.use({ viewport: { width: 360, height: 780 } });

/** The sign-in began half an hour ago, and nobody has opened the lock or confirmed since. */
async function signedInLongAgo(email: string) {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora", { max: 1 });
  try {
    await sql`
      INSERT INTO sign_in_locks (family_id, user_id, signed_in_at, opened_at)
      SELECT DISTINCT s.family_id, s.user_id, now() - interval '30 minutes', now() - interval '30 minutes'
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = ${email} AND s.revoked_at IS NULL
      ON CONFLICT (family_id) DO UPDATE SET signed_in_at = EXCLUDED.signed_in_at, opened_at = EXCLUDED.opened_at`;
  } finally {
    await sql.end();
  }
}

test("downloading the business's records asks Confirm it's you; Cancel stops it, the password lets it through", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { email } = await shop(request);
  await signIn(page, email);
  await page.goto("/app/settings?tab=organization");
  await signedInLongAgo(email);

  // While the settings page settles, the tab can briefly show twice; wait for the one that stays.
  await expect(page.getByTestId("export-download")).toHaveCount(1);
  await page.getByTestId("export-download").click();
  const screen = page.getByTestId("screen-lock");
  await expect(screen.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
  await expect(screen.getByTestId("screen-lock-lead")).toHaveText("Before you download these records, check it's really you.");
  await page.screenshot({ path: test.info().outputPath("confirm.png") });
  await screen.getByTestId("confirm-cancel").click();
  await expect(screen).toBeHidden();
  await expect(page.getByText("Confirm it's you to download the records.")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByTestId("export-download").click();
  await screen.getByTestId("unlock-password").fill(password);
  await screen.getByRole("button", { name: "Confirm" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await expect(screen).toBeHidden();

  // Confirmed a moment ago: the next one goes straight through.
  const again = page.waitForEvent("download");
  await page.getByTestId("export-download").click();
  await again;
  await expect(screen).toHaveCount(0);
});
