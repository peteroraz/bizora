import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

const account = { bankName: "GTBank", accountName: "VIGOTECH LTD", accountNumber: "0123 456 789" };

/** ADR-142: the shop's official payment account, shown before WhatsApp, and changed only slowly and loudly. */
describe("ADR-142: the account customers pay into, against WhatsApp hijacking", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let admin = "";
  let manager = "";
  const shown = async (handle = "vigotech") => (await request(h.http).get(`/api/v1/public/storefronts/${handle}`).expect(200)).body.data.storefront.paymentAccount;
  const mine = async (token = owner.token) => (await request(h.http).get("/api/v1/online/payment-account").set(auth(token)).expect(200)).body.data.paymentAccount;
  const mails = (subject: string) => h.email.delivered.filter((message) => message.subject.includes(subject));
  /** Moves every waiting change of the shop to have started, as if 24 hours had passed. */
  const waitADay = async (tenantId: string) => {
    await h.client.query("ALTER TABLE online_payment_accounts DISABLE TRIGGER online_payment_accounts_kept");
    await h.client.query("UPDATE online_payment_accounts SET shows_from = now(), set_at = least(set_at, now()) WHERE tenant_id = $1 AND shows_from > now() AND cancelled_at IS NULL", [tenantId]);
    await h.client.query("ALTER TABLE online_payment_accounts ENABLE TRIGGER online_payment_accounts_kept");
  };

  beforeAll(async () => {
    h = await boot(testEnv({ EMAIL_PROVIDER: "console" }));
    owner = await shop(h.http, "owner@payaccount.test", "VIGOTECH");
    other = await shop(h.http, "other@payaccount.test", "Quiet Provisions");
    for (const [who, handle] of [
      [owner, "vigotech"],
      [other, "quiet-provisions"],
    ] as const) {
      await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(who.token)).send({ handle }).expect(200);
      await product(h.http, who.token, `${handle} rice`, "100000");
      await request(h.http).post("/api/v1/online/listings/add-all").set(auth(who.token)).send({}).expect(200);
      await request(h.http).put("/api/v1/online/settings").set(auth(who.token)).send({ published: true }).expect(200);
    }
    admin = await staff(h.http, owner, "admin@payaccount.test", "ADMINISTRATOR");
    manager = await staff(h.http, owner, "manager@payaccount.test", "MANAGER");
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  it("shows no account until the owner sets one; the first shows at once, and the owners are emailed", async () => {
    expect(await shown()).toBeNull();
    expect(await mine()).toMatchObject({ current: null, pending: null, canChange: true });
    // An administrator can look, but not set it; a manager can't even look.
    expect((await mine(admin)).canChange).toBe(false);
    await request(h.http).put("/api/v1/online/payment-account").set(auth(admin)).send(account).expect(403);
    await request(h.http).get("/api/v1/online/payment-account").set(auth(manager)).expect(403);
    await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send({ ...account, accountNumber: "12" }).expect(400);

    const set = await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send(account).expect(200);
    expect(set.body.data.outcome).toBe("set");
    expect(await shown()).toMatchObject({ bankName: "GTBank", accountName: "VIGOTECH LTD", accountNumber: "0123456789", changedOn: null });
    expect(mails("Payment account set for VIGOTECH")).toHaveLength(1);
    expect(mails("Payment account set for VIGOTECH")[0]!.to).toBe("owner@payaccount.test");
    // Another shop's storefront shows nothing of it.
    expect(await shown("quiet-provisions")).toBeNull();
  });

  it("waits 24 hours before a change shows, emails the owners, and lets the owner cancel it", async () => {
    const changed = await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send({ bankName: "Opay", accountName: "A STRANGER", accountNumber: "9988776655" }).expect(200);
    expect(changed.body.data.outcome).toBe("started");
    // Customers still see the real account.
    expect(await shown()).toMatchObject({ accountNumber: "0123456789" });
    const view = await mine();
    expect(view.current).toMatchObject({ accountNumber: "0123456789" });
    expect(view.pending).toMatchObject({ accountNumber: "9988776655", removal: false });
    const hours = (Date.parse(view.pending.showsFrom) - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    const warning = mails("Payment account changing for VIGOTECH");
    expect(warning).toHaveLength(1);
    expect(warning[0]!.text).toContain("9988776655");
    expect(warning[0]!.text).toContain("Cancel change");

    await request(h.http).post("/api/v1/online/payment-account/cancel").set(auth(admin)).send({}).expect(403);
    await request(h.http).post("/api/v1/online/payment-account/cancel").set(auth(owner.token)).send({}).expect(200);
    expect((await mine()).pending).toBeNull();
    expect(mails("Payment account change cancelled for VIGOTECH")).toHaveLength(1);
    await request(h.http).post("/api/v1/online/payment-account/cancel").set(auth(owner.token)).send({}).expect(409);
  });

  it("starts the 24 hours again when a waiting change is replaced, and cancels it when set back", async () => {
    await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send({ ...account, bankName: "Zenith Bank", accountNumber: "1111122222" }).expect(200);
    const again = await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send({ ...account, bankName: "Access Bank", accountNumber: "3333344444" }).expect(200);
    expect(again.body.data.paymentAccount.pending).toMatchObject({ bankName: "Access Bank" });
    const { rows } = await h.client.query<{ waiting: number }>("SELECT count(*)::int AS waiting FROM online_payment_accounts WHERE tenant_id = $1 AND shows_from > now() AND cancelled_at IS NULL", [owner.tenantId]);
    expect(rows[0]!.waiting).toBe(1);
    const back = await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send(account).expect(200);
    expect(back.body.data).toMatchObject({ outcome: "cancelled", paymentAccount: { pending: null } });
    expect((await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send(account).expect(200)).body.data.outcome).toBe("unchanged");
  });

  it("shows the new account once the 24 hours pass, saying when it changed", async () => {
    await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send({ ...account, bankName: "Access Bank", accountNumber: "3333344444" }).expect(200);
    await waitADay(owner.tenantId);
    const now = await shown();
    expect(now).toMatchObject({ bankName: "Access Bank", accountNumber: "3333344444" });
    expect(now.changedOn).toBe(now.since);
    expect((await mine()).pending).toBeNull();
  });

  it("stops showing the account only after 24 hours too", async () => {
    await request(h.http).delete("/api/v1/online/payment-account").set(auth(admin)).expect(403);
    await request(h.http).delete("/api/v1/online/payment-account").set(auth(owner.token)).expect(200);
    expect(await shown()).toMatchObject({ accountNumber: "3333344444" });
    expect((await mine()).pending).toMatchObject({ removal: true, accountNumber: null });
    expect(mails("Payment account being removed for VIGOTECH")).toHaveLength(1);
    await waitADay(owner.tenantId);
    expect(await shown()).toBeNull();
    await request(h.http).delete("/api/v1/online/payment-account").set(auth(owner.token)).expect(409);
    // Setting one again after a removal waits too: only a shop's very first account shows at once.
    expect((await request(h.http).put("/api/v1/online/payment-account").set(auth(owner.token)).send(account).expect(200)).body.data.outcome).toBe("started");
    expect(await shown()).toBeNull();
  });

  it("never deletes or rewrites what customers were shown", async () => {
    await expect(h.client.query("DELETE FROM online_payment_accounts WHERE tenant_id = $1", [owner.tenantId])).rejects.toThrow(/cannot be deleted/);
    await expect(h.client.query("UPDATE online_payment_accounts SET account_number = '5555566666' WHERE tenant_id = $1", [owner.tenantId])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("UPDATE online_payment_accounts SET cancelled_at = now(), cancelled_by_user_id = set_by_user_id WHERE tenant_id = $1 AND shows_from <= now()", [owner.tenantId])).rejects.toThrow(
      /Only a change still waiting/,
    );
    const log = await h.client.query<{ action: string }>("SELECT action FROM audit_events WHERE tenant_id = $1 AND action LIKE 'online.payment_account%' ORDER BY created_at", [owner.tenantId]);
    expect(log.rows.map((row) => row.action)).toContain("online.payment_account_change_started");
    expect(log.rows.map((row) => row.action)).toContain("online.payment_account_removal_started");
    // The other shop was never touched.
    expect((await mine(other.token)).current).toBeNull();
  });
});
