import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { coopJournalEntries, coopJournalLines } from "./db/schema.js";
import { CoopLedgerService } from "./modules/coop/ledger.service.js";
import { SpaceDb } from "./modules/spaces/space-db.js";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());

/** Cooperatives CO4: each group's own double-entry ledger (ADR-135). Every posting rule, and what the database refuses. */
describe("Cooperatives CO4: the group ledger (ADR-135)", () => {
  let h: Harness;
  let ledger: CoopLedgerService;
  let spaceDb: SpaceDb;
  let token = "";
  let userId = "";
  let thrift = "";
  let ajo = "";
  let collector = "";
  const members: Record<string, string> = {};
  const today = lagosDay();
  const N = (naira: number) => BigInt(naira) * 100n;

  const startGroup = async (name: string, label: "thrift" | "ajo") => {
    const rules = label === "ajo" ? { payoutOrder: "fixed" } : { withdrawal: { noticeDays: 0, minBalanceMinor: "0", feeMinor: "0" } };
    const response = await request(h.http)
      .post("/api/v1/groups")
      .set(auth(token))
      .send({ name, label, currency: "NGN", rules: { contributionMinor: "100000", frequency: "weekly", startOn: today, ...rules } })
      .expect(201);
    return response.body.data.group.id as string;
  };

  beforeAll(async () => {
    h = await boot();
    ledger = h.app.get(CoopLedgerService);
    spaceDb = h.app.get(SpaceDb);
    const owner = await request(h.http).post("/api/v1/auth/register").send({ email: "nkechi@ledger.test", password, displayName: "Nkechi", intent: "groups" }).expect(201);
    token = owner.body.data.accessToken;
    userId = owner.body.data.user.id;
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [userId]);
    thrift = await startGroup("Market thrift", "thrift");
    ajo = await startGroup("Line 4 ajo", "ajo");
    await request(h.http).post(`/api/v1/groups/${thrift}/members/import`).set(auth(token)).send({ text: "Ada\nMusa" }).expect(201);
    for (const member of (await request(h.http).get(`/api/v1/groups/${thrift}/members`).set(auth(token)).expect(200)).body.data.items) members[member.name] = member.id;
    // The collector is an officer; their account is the cash they hold.
    const invite = (await request(h.http).post(`/api/v1/groups/${thrift}/officers/invites`).set(auth(token)).send({ role: "collector" }).expect(201)).body.data;
    const tunde = await request(h.http).post("/api/v1/auth/register").send({ email: "tunde@ledger.test", password, displayName: "Tunde", intent: "groups" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(auth(tunde.body.data.accessToken)).send({ token: invite.token }).expect(201);
    collector = (await h.client.query("SELECT id FROM space_members WHERE space_id = $1 AND role = 'collector'", [thrift])).rows[0].id;
  });

  afterAll(async () => {
    await h.close();
  });

  it("posts every rule for a savings group, and what is held always equals what is owed plus income", async () => {
    const at = { spaceId: thrift, on: today, userId };
    const balances = await spaceDb.run(thrift, async (tx) => {
      // Ada pays ₦5,000 to the collector; Musa ₦3,000 by transfer to the bank.
      await ledger.verifiedCollection(tx, { ...at, collectionId: randomUUID(), memberId: members.Ada!, groupKind: "savings", holder: { kind: "collector", officerId: collector }, amountMinor: N(5000) });
      await ledger.verifiedCollection(tx, { ...at, collectionId: randomUUID(), memberId: members.Musa!, groupKind: "savings", holder: { kind: "bank" }, amountMinor: N(3000) });
      // The collector hands ₦4,000 to the treasurer.
      await ledger.confirmedHandover(tx, { ...at, handoverId: randomUUID(), from: { kind: "collector", officerId: collector }, to: { kind: "treasurer" }, amountMinor: N(4000) });
      // A ₦200 penalty for Musa, a ₦100 fee for Ada.
      await ledger.charged(tx, { ...at, chargeId: randomUUID(), memberId: members.Musa!, kind: "penalty", amountMinor: N(200) });
      await ledger.charged(tx, { ...at, chargeId: randomUUID(), memberId: members.Ada!, kind: "fee", amountMinor: N(100) });
      // Ada withdraws ₦1,500 from the treasurer.
      await ledger.settledWithdrawal(tx, { ...at, withdrawalId: randomUUID(), memberId: members.Ada!, from: { kind: "treasurer" }, amountMinor: N(1500) });
      return ledger.balances(tx, thrift);
    });
    expect(balances.places).toEqual({ bank: N(3000), treasurer: N(2500), collectors: [{ officerId: collector, heldMinor: N(1000) }] });
    expect(Object.fromEntries(balances.members.map((member) => [member.memberId, member.savedMinor]))).toEqual({ [members.Ada!]: N(3400), [members.Musa!]: N(2800) });
    expect({ fees: balances.feesMinor, penalties: balances.penaltiesMinor }).toEqual({ fees: N(100), penalties: N(200) });
    expect(balances.heldMinor).toBe(N(6500));
    expect(balances.heldMinor).toBe(balances.owedMinor + balances.incomeMinor);
  });

  it("posts a rotating group's collections to the pot, and the payout from it", async () => {
    const member = (await request(h.http).post(`/api/v1/groups/${ajo}/members`).set(auth(token)).send({ name: "Bisi" }).expect(201)).body.data.member as { id: string };
    const at = { spaceId: ajo, on: today, userId };
    const balances = await spaceDb.run(ajo, async (tx) => {
      await ledger.verifiedCollection(tx, { ...at, collectionId: randomUUID(), memberId: member.id, groupKind: "rotating", holder: { kind: "treasurer" }, amountMinor: N(10000) });
      await ledger.paidPayout(tx, { ...at, payoutId: randomUUID(), from: { kind: "treasurer" }, amountMinor: N(8000) });
      return ledger.balances(tx, ajo);
    });
    expect(balances.potMinor).toBe(N(2000));
    expect(balances.places.treasurer).toBe(N(2000));
    expect(balances.members).toEqual([]);
    expect(balances.heldMinor).toBe(balances.owedMinor + balances.incomeMinor);
  });

  it("posts a record once however often it is sent, and reverses it once, keeping the original", async () => {
    const collectionId = randomUUID();
    const post = () =>
      spaceDb.run(thrift, (tx) => ledger.verifiedCollection(tx, { spaceId: thrift, on: today, userId, collectionId, memberId: members.Ada!, groupKind: "savings", holder: { kind: "bank" }, amountMinor: N(700) }));
    const first = await post();
    const again = await post();
    expect(again).toEqual({ entryId: first.entryId, replayed: true });
    const before = await spaceDb.run(thrift, (tx) => ledger.balances(tx, thrift));
    const undone = await spaceDb.run(thrift, (tx) => ledger.reverse(tx, { spaceId: thrift, sourceType: "collection", sourceId: collectionId, on: today, userId, memo: "Wrong member" }));
    expect((await spaceDb.run(thrift, (tx) => ledger.reverse(tx, { spaceId: thrift, sourceType: "collection", sourceId: collectionId, on: today, userId }))).replayed).toBe(true);
    const after = await spaceDb.run(thrift, (tx) => ledger.balances(tx, thrift));
    expect(after.places.bank).toBe(before.places.bank - N(700));
    // Both entries stay.
    expect((await h.client.query("SELECT count(*)::int AS n FROM coop_journal_entries WHERE source_id = $1", [collectionId])).rows[0].n).toBe(2);
    expect(undone.replayed).toBe(false);
    // Posting a reversed record again doesn't make a third entry.
    expect((await post()).replayed).toBe(true);
  });

  it("refuses amounts of 0 or less, and a hand-over to a collector", async () => {
    await expect(spaceDb.run(thrift, (tx) => ledger.charged(tx, { spaceId: thrift, on: today, userId, chargeId: randomUUID(), memberId: members.Ada!, kind: "fee", amountMinor: 0n }))).rejects.toThrow(/more than 0/);
    await expect(
      spaceDb.run(thrift, (tx) => ledger.confirmedHandover(tx, { spaceId: thrift, on: today, userId, handoverId: randomUUID(), from: { kind: "collector", officerId: collector }, to: { kind: "collector", officerId: collector }, amountMinor: N(1) })),
    ).rejects.toThrow(/treasurer or the bank/);
  });

  it("refuses an unbalanced entry, a line on another group's account, and any change afterwards", async () => {
    const bank = await spaceDb.run(thrift, (tx) => ledger.account(tx, thrift, { kind: "bank" }));
    const fees = await spaceDb.run(thrift, (tx) => ledger.account(tx, thrift, { kind: "fees" }));
    const ajoBank = await spaceDb.run(ajo, (tx) => ledger.account(tx, ajo, { kind: "bank" }));
    const entry = (id: string) => ({ id, spaceId: thrift, postedOn: today, sourceType: "charge" as const, sourceId: randomUUID(), createdByUserId: userId });

    // One line that doesn't balance.
    await expect(
      spaceDb.run(thrift, async (tx) => {
        const id = randomUUID();
        await tx.insert(coopJournalEntries).values(entry(id));
        await tx.insert(coopJournalLines).values({ id: randomUUID(), entryId: id, spaceId: thrift, accountId: bank, amountMinor: 500n });
      }),
    ).rejects.toThrow(/not balanced/);
    // Balanced, but with a line on the ajo's account: the group's own role can't see it, and the database refuses it.
    await expect(
      spaceDb.run(thrift, async (tx) => {
        const id = randomUUID();
        await tx.insert(coopJournalEntries).values(entry(id));
        await tx.insert(coopJournalLines).values([
          { id: randomUUID(), entryId: id, spaceId: thrift, accountId: bank, amountMinor: 500n },
          { id: randomUUID(), entryId: id, spaceId: thrift, accountId: ajoBank, amountMinor: -500n },
        ]);
      }),
    ).rejects.toThrow(/not balanced or not in one group/);
    // Even as the tables' owner, past the row security.
    await expect(
      (async () => {
        await h.client.query("BEGIN");
        try {
          const id = randomUUID();
          await h.client.query("INSERT INTO coop_journal_entries (id, space_id, posted_on, source_type, source_id, created_by_user_id) VALUES ($1, $2, $3, 'charge', $4, $5)", [id, thrift, today, randomUUID(), userId]);
          await h.client.query("INSERT INTO coop_journal_lines (id, entry_id, space_id, account_id, amount_minor) VALUES ($1, $2, $3, $4, 500), ($5, $2, $3, $6, -500)", [randomUUID(), id, thrift, bank, randomUUID(), ajoBank]);
          await h.client.query("COMMIT");
        } catch (error) {
          await h.client.query("ROLLBACK");
          throw error;
        }
      })(),
    ).rejects.toThrow(/not in one group/);
    // A good entry, then trying to change it.
    await spaceDb.run(thrift, async (tx) => {
      const id = randomUUID();
      await tx.insert(coopJournalEntries).values(entry(id));
      await tx.insert(coopJournalLines).values([
        { id: randomUUID(), entryId: id, spaceId: thrift, accountId: bank, amountMinor: 500n },
        { id: randomUUID(), entryId: id, spaceId: thrift, accountId: fees, amountMinor: -500n },
      ]);
    });
    await expect(h.client.query("UPDATE coop_journal_lines SET amount_minor = 1 WHERE space_id = $1", [thrift])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("DELETE FROM coop_journal_entries WHERE space_id = $1", [thrift])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("UPDATE coop_accounts SET code = 'x' WHERE space_id = $1", [thrift])).rejects.toThrow(/cannot be changed/);
    // The group's own role can't even see the other group's lines.
    const seen = await spaceDb.run(thrift, (tx) => tx.execute(sql`SELECT count(*)::int AS n FROM coop_journal_lines WHERE space_id = ${ajo}::uuid`));
    expect(((seen as unknown as { rows?: { n: number }[] }).rows ?? (seen as unknown as { n: number }[]))[0]!.n).toBe(0);
  });
});
