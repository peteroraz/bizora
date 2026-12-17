import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// The recipient's side of a confirmation link (ADR-111), on a small phone, with no account.

const databaseUrl = process.env.DATABASE_URL ?? "postgres://bizora:bizora@localhost:5432/bizora";

test.use({ viewport: { width: 360, height: 780 } });

test("Emeka opens the link from WhatsApp, says he received the money, and the link can't be answered twice", async ({ page, request }) => {
  const stamp = Date.now();
  const registered = await request.post("/api/v1/auth/register", {
    data: { email: `ada-${stamp}@confirm.test`, password: "LocalOnly!Passw0rd", displayName: "Ada Okafor", intent: "my_books", acceptTerms: true },
  });
  expect(registered.status()).toBe(201);
  const userId = (await registered.json()).data.user.id as string;

  // The link My Books will make (MB4), made here directly: only the token's hash is stored.
  const token = randomBytes(32).toString("base64url");
  const sql = postgres(databaseUrl, { max: 1 });
  const space = randomUUID();
  const snapshot = { senderName: "Ada Okafor", recipientLabel: "Emeka Hardware", amountMinor: "2500000", currency: "NGN", occurredOn: "2026-12-16", referenceLast4: "4321", bank: "GTBank" };
  try {
    await sql`INSERT INTO spaces (id, kind, name, currency, time_zone, owner_user_id) VALUES (${space}, 'book', 'Ada household', 'NGN', 'Africa/Lagos', ${userId})`;
    await sql`INSERT INTO confirmation_requests (id, space_id, entity_type, entity_id, token_hash, snapshot, snapshot_sha256, expires_at, created_by_user_id)
      VALUES (${randomUUID()}, ${space}, 'book_entry', ${randomUUID()}, ${createHash("sha256").update(token).digest("hex")}, ${sql.json(snapshot)}, ${"0".repeat(64)}, now() + interval '7 days', ${userId})`;

    await page.goto(`/c#${token}`);
    const card = page.getByTestId("confirm-page");
    await expect(card.getByTestId("confirm-claim")).toHaveText("Ada Okafor says they sent you ₦25,000.00 on 16 Dec 2026.");
    await expect(card).toContainText("Reference ending 4321");
    await expect(card).toContainText("never ask you for a password, a PIN, a code or money");
    await card.getByLabel("Yes, I received it").check();
    await expect(card.getByTestId("confirm-notice")).toContainText("your network address, your phone or computer and browser");
    const send = card.getByRole("button", { name: "Send my answer" });
    await expect(send).toBeDisabled();
    await card.getByLabel("Type your full name").fill("Emeka Obi");
    await card.getByLabel(/I confirm this is true/).check();
    await send.click();
    await expect(card.getByTestId("confirm-done")).toContainText("You answered: Yes, I received it.");

    const [answer] = await sql`SELECT a.answer, a.typed_name, a.evidence_level, d.user_agent, d.screen, d.seen_before_id IS NOT NULL AS seen
      FROM confirmation_answers a JOIN confirmation_devices d ON d.answer_id = a.id JOIN confirmation_requests r ON r.id = a.request_id WHERE r.space_id = ${space}`;
    expect(answer).toMatchObject({ answer: "received", typed_name: "Emeka Obi", evidence_level: "link", seen: true });
    expect(answer?.screen).toMatch(/^\d+x\d+$/);
    expect(answer?.user_agent).toContain("Mozilla");

    await page.reload();
    await expect(card.getByTestId("confirm-state")).toHaveText("This link was already answered: Yes, I received it.");
    await expect(card.getByRole("button", { name: "Send my answer" })).toHaveCount(0);
  } finally {
    await sql.end();
  }
});
