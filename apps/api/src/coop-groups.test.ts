import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, shop, type Harness } from "./test-support.js";

/** The local date in Lagos, the groups' time zone here. */
const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

const ajoRules = (overrides: Record<string, unknown> = {}) => ({
  contributionMinor: "500000",
  frequency: "weekly",
  startOn: lagosDay(),
  payoutOrder: "fixed",
  penalty: { amountMinor: "50000", graceDays: 2 },
  approvals: { payouts: 2, withdrawals: 1, corrections: 1 },
  otherRules: "Pay by Friday 6pm.\u0000  ",
  ...overrides,
});

describe("Cooperatives CO1: groups and their rules (ADR-131)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let ajo = "";

  beforeAll(async () => {
    h = await boot();
    for (const name of ["nkechi", "tunde", "musa", "off"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@groups.test`, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      if (name !== "off") await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people[name]!.id]);
    }
  });

  afterAll(async () => {
    await h.close();
  });

  it("starts a group only with Cooperatives switched on, with the owner's rules as version 1", async () => {
    const refused = await request(h.http).post("/api/v1/groups").set(as("off")).send({ name: "Market ajo", label: "ajo", currency: "NGN", rules: ajoRules() }).expect(403);
    expect(refused.body.error.code).toBe("FEATURE_OFF");

    const made = await request(h.http)
      .post("/api/v1/groups")
      .set(as("nkechi"))
      .send({ name: "Balogun Friday ajo", label: "ajo", currency: "NGN", area: "Balogun market", contactName: "Mama Nkechi", contactPhone: "0803 123 4567", rules: ajoRules() })
      .expect(201);
    ajo = made.body.data.group.id;
    expect(made.body.data.group).toMatchObject({ kind: "rotating", label: "ajo", role: "owner", currency: "NGN" });

    const got = await request(h.http).get(`/api/v1/groups/${ajo}`).set(as("nkechi")).expect(200);
    expect(got.body.data.group).toMatchObject({ name: "Balogun Friday ajo", kind: "rotating", area: "Balogun market", contactPhone: "0803 123 4567", showMemberNames: false, role: "owner" });
    expect(got.body.data.rules).toMatchObject({ version: 1, effectiveFrom: lagosDay(), rules: { contributionMinor: "500000", frequency: "weekly", payoutOrder: "fixed", payoutsPerRound: 1, adminFeeMinor: "0", withdrawal: null, approvals: { payouts: 2 } } });
    // Their own words, cleaned to plain text.
    expect(got.body.data.rules.rules.otherRules).toBe("Pay by Friday 6pm.");
    expect(got.body.data.upcoming).toEqual([]);

    const list = await request(h.http).get("/api/v1/groups").set(as("nkechi")).expect(200);
    expect(list.body.data.items).toEqual([expect.objectContaining({ id: ajo, kind: "rotating", label: "ajo", role: "owner" })]);
    // It's a group, not a book, everywhere else.
    expect((await request(h.http).get("/api/v1/books").set(as("nkechi")).expect(200)).body.data.items).toEqual([]);
    await request(h.http).get(`/api/v1/books/${ajo}`).set(as("nkechi")).expect(403);
  });

  it("checks the rules against the kind of group", async () => {
    const send = (body: Record<string, unknown>) => request(h.http).post("/api/v1/groups").set(as("tunde")).send({ name: "Test", currency: "NGN", ...body });
    // Rotating: a payout order is needed, withdrawal rules aren't.
    expect((await send({ label: "esusu", rules: ajoRules({ payoutOrder: null }) }).expect(400)).body.error.fieldErrors[0].field).toBe("payoutOrder");
    expect((await send({ label: "adashe", rules: ajoRules({ withdrawal: { noticeDays: 7, minBalanceMinor: "0", feeMinor: "0" } }) }).expect(400)).body.error.fieldErrors[0].field).toBe("withdrawal");
    // Savings (daily collection): withdrawal rules are needed, a payout order isn't.
    expect((await send({ label: "alajo", rules: ajoRules({ payoutOrder: null, frequency: "daily" }) }).expect(400)).body.error.fieldErrors[0].field).toBe("withdrawal");
    // "Other": the organiser chooses the kind.
    expect((await send({ label: "other", rules: ajoRules() }).expect(400)).body.error.fieldErrors[0].field).toBe("kind");
    await send({ label: "ajo", rules: ajoRules({ contributionMinor: "0" }) }).expect(400);
    await send({ label: "ajo", rules: ajoRules({ contributionMinor: 5000 }) }).expect(400);
    await send({ label: "ajo", rules: ajoRules({ frequency: "yearly" }) }).expect(400);
    await send({ label: "ajo", rules: ajoRules({ extra: true }) }).expect(400);

    const savings = await send({
      label: "alajo",
      rules: ajoRules({ payoutOrder: null, frequency: "daily", contributionMinor: "20000", withdrawal: { noticeDays: 3, minBalanceMinor: "0", feeMinor: "20000" } }),
    }).expect(201);
    expect(savings.body.data.group).toMatchObject({ kind: "savings", label: "alajo" });
    const other = await send({ label: "other", kind: "rotating", rules: ajoRules({ payoutOrder: "lot" }) }).expect(201);
    expect(other.body.data.group.kind).toBe("rotating");
  });

  it("changes the rules as a new version from a date; past versions never change", async () => {
    await request(h.http).post(`/api/v1/groups/${ajo}/rules`).set(as("nkechi")).send({ effectiveFrom: lagosDay(-1), rules: ajoRules({ contributionMinor: "600000" }) }).expect(400);
    const changed = await request(h.http).post(`/api/v1/groups/${ajo}/rules`).set(as("nkechi")).send({ effectiveFrom: lagosDay(7), rules: ajoRules({ contributionMinor: "600000" }) }).expect(201);
    // Today's rules are still version 1; the change waits for its date.
    expect(changed.body.data.rules).toMatchObject({ version: 1, rules: { contributionMinor: "500000" } });
    expect(changed.body.data.upcoming).toEqual([expect.objectContaining({ version: 2, effectiveFrom: lagosDay(7), rules: expect.objectContaining({ contributionMinor: "600000" }) })]);
    expect(changed.body.data.versions.map((version: { version: number }) => version.version)).toEqual([2, 1]);
    // Not before the last change's date, and still checked against the kind.
    await request(h.http).post(`/api/v1/groups/${ajo}/rules`).set(as("nkechi")).send({ effectiveFrom: lagosDay(3), rules: ajoRules() }).expect(400);
    await request(h.http).post(`/api/v1/groups/${ajo}/rules`).set(as("nkechi")).send({ effectiveFrom: lagosDay(7), rules: ajoRules({ payoutOrder: null }) }).expect(400);

    await expect(h.client.query("UPDATE coop_rule_versions SET rules = '{}'::jsonb WHERE space_id = $1", [ajo])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("DELETE FROM coop_rule_versions WHERE space_id = $1", [ajo])).rejects.toThrow(/cannot be changed/);
  });

  it("lets the owner and secretary keep the profile, only the owner change the rules, and nobody else in", async () => {
    for (const [name, role] of [["tunde", "secretary"], ["musa", "collector"]] as const) {
      await h.client.query("INSERT INTO space_members (id, space_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, $3)", [ajo, people[name]!.id, role]);
    }
    const updated = await request(h.http).patch(`/api/v1/groups/${ajo}`).set(as("tunde")).send({ description: "Friday contributions for Line 4 traders", showMemberNames: true }).expect(200);
    expect(updated.body.data.group).toMatchObject({ description: "Friday contributions for Line 4 traders", showMemberNames: true, area: "Balogun market", name: "Balogun Friday ajo", role: "secretary" });
    await request(h.http).patch(`/api/v1/groups/${ajo}`).set(as("tunde")).send({ name: "" }).expect(400);
    await request(h.http).post(`/api/v1/groups/${ajo}/rules`).set(as("tunde")).send({ effectiveFrom: lagosDay(7), rules: ajoRules() }).expect(403);

    // A collector sees the group and its rules, and changes nothing.
    const seen = await request(h.http).get(`/api/v1/groups/${ajo}`).set(as("musa")).expect(200);
    expect(seen.body.data.group.role).toBe("collector");
    await request(h.http).patch(`/api/v1/groups/${ajo}`).set(as("musa")).send({ description: "x" }).expect(403);

    // Someone outside the group, and a shop phone, are told it doesn't exist.
    await request(h.http).get(`/api/v1/groups/${ajo}`).set(as("off")).expect(404);
    const trader = await shop(h.http, "ada@groups-shop.test", "Ada Fabrics");
    await request(h.http).get("/api/v1/groups").set(auth(trader.token)).expect(200);
    await request(h.http).get(`/api/v1/groups/${ajo}`).set(auth(trader.token)).expect(404);
  });
});
