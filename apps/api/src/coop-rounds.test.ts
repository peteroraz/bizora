import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { auth, boot, password, testEnv, type Harness } from "./test-support.js";

const CRON = "cron-secret-for-tests-0123456789-abcdef";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

/** Cooperatives CO3: rounds and what each member owes (ADR-134). */
describe("Cooperatives CO3: rounds and what is owed (ADR-134)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let weekly = "";
  const G = (group: string, rest = "") => `/api/v1/groups/${group}${rest}`;
  const start = (name: string, rules: object, label = "ajo") =>
    request(h.http)
      .post("/api/v1/groups")
      .set(as("nkechi"))
      .send({ name, label, currency: "NGN", rules: { contributionMinor: "500000", payoutOrder: label === "alajo" ? null : "fixed", ...(label === "alajo" ? { withdrawal: { noticeDays: 0, minBalanceMinor: "0", feeMinor: "0" } } : {}), ...rules } })
      .expect(201)
      .then((response) => response.body.data.group.id as string);

  beforeAll(async () => {
    h = await boot({ ...testEnv(), CRON_SECRET: CRON });
    for (const name of ["nkechi", "tunde", "stranger"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@rounds.test`, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people.nkechi!.id]);
    // A weekly ajo whose first round was three weeks ago: rounds 1 to 4, the last one today.
    weekly = await start("Line 4 ajo", { frequency: "weekly", startOn: lagosDay(-21) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await h.close();
  });

  it("makes the rounds that fell due, numbered from the first, once however often the group is opened", async () => {
    const first = (await request(h.http).get(G(weekly, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    await request(h.http).get(G(weekly, "/rounds")).set(as("nkechi")).expect(200);
    await request(h.http).get(G(weekly)).set(as("nkechi")).expect(200);
    expect(first.items.map((round: { number: number; dueOn: string }) => [round.number, round.dueOn])).toEqual([
      [4, lagosDay()],
      [3, lagosDay(-7)],
      [2, lagosDay(-14)],
      [1, lagosDay(-21)],
    ]);
    expect(first.coming[0]).toMatchObject({ number: 5, dueOn: lagosDay(7) });
    const made = (await h.client.query("SELECT count(*)::int AS n FROM coop_rounds WHERE space_id = $1", [weekly])).rows[0].n;
    expect(made).toBe(4);
  });

  it("charges members who joined by each round, at their own amount or the rules', and works out arrears", async () => {
    // The WhatsApp list, all from the first round; one member by hand from today.
    await request(h.http).post(G(weekly, "/members/import")).set(as("nkechi")).send({ text: "Ada Obi 0803 123 4567\nMusa Bello 0805 222 3344", joinedOn: lagosDay(-21) }).expect(201);
    await request(h.http).post(G(weekly, "/members")).set(as("nkechi")).send({ name: "Baba Sule", joinedOn: lagosDay(-7), contributionMinor: "1000000" }).expect(201);
    await request(h.http).post(G(weekly, "/members")).set(as("nkechi")).send({ name: "Kemi New" }).expect(201);

    const rounds = (await request(h.http).get(G(weekly, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    const expected = Object.fromEntries(rounds.items.map((round: { number: number; expectedMinor: string; membersOwing: number }) => [round.number, [round.expectedMinor, round.membersOwing]]));
    expect(expected).toEqual({ 1: ["1000000", 2], 2: ["1000000", 2], 3: ["2000000", 3], 4: ["2500000", 4] });
    // The next round expects everyone active, each at their amount.
    expect(rounds.coming[0].expectedMinor).toBe("2500000");

    // Arrears: rounds that have passed (not today's), the most owed first.
    const arrears = (await request(h.http).get(G(weekly, "/arrears")).set(as("nkechi")).expect(200)).body.data;
    expect(arrears.totals).toEqual({ outstandingMinor: "4000000", members: 3 });
    expect(arrears.items.map((item: { name: string; outstandingMinor: string; rounds: number; oldestDueOn: string }) => [item.name, item.outstandingMinor, item.rounds, item.oldestDueOn])).toEqual([
      ["Ada Obi", "1500000", 3, lagosDay(-21)],
      ["Musa Bello", "1500000", 3, lagosDay(-21)],
      ["Baba Sule", "1000000", 1, lagosDay(-7)],
    ]);
    expect(arrears.items[0]).toMatchObject({ phone: "+2348031234567", pastGrace: true });

    const round3 = rounds.items.find((round: { number: number }) => round.number === 3);
    const detail = (await request(h.http).get(G(weekly, `/rounds/${round3.id}`)).set(as("nkechi")).expect(200)).body.data;
    expect(detail.round).toMatchObject({ number: 3, passed: true, expectedMinor: "2000000", paidMinor: "0" });
    expect(detail.members.map((line: { name: string; owedMinor: string }) => [line.name, line.owedMinor])).toEqual([
      ["Ada Obi", "500000"],
      ["Musa Bello", "500000"],
      ["Baba Sule", "1000000"],
    ]);

    const ada = (await request(h.http).get(G(weekly, "/members?q=Ada")).set(as("nkechi")).expect(200)).body.data.items[0];
    const page = (await request(h.http).get(G(weekly, `/members/${ada.id}`)).set(as("nkechi")).expect(200)).body.data;
    // Outstanding: expected so far (today's round too) less what was verified (ADR-136).
    expect(page.rounds).toMatchObject({ expectedMinor: "2000000", outstandingMinor: "2000000", next: { number: 5, dueOn: lagosDay(7) } });
    const group = (await request(h.http).get(G(weekly)).set(as("nkechi")).expect(200)).body.data.group;
    expect(group.rounds).toMatchObject({ last: { number: 4 }, next: { number: 5 }, arrears: { outstandingMinor: "4000000", members: 3 } });
  });

  it("shows who collects each round in a rotating group from the payout order", async () => {
    const [ada, musa] = (await request(h.http).get(G(weekly, "/members")).set(as("nkechi")).expect(200)).body.data.items;
    await request(h.http).patch(G(weekly, `/members/${musa.id}`)).set(as("nkechi")).send({ payoutPosition: 4 }).expect(200);
    await request(h.http).patch(G(weekly, `/members/${ada.id}`)).set(as("nkechi")).send({ payoutPosition: 5 }).expect(200);
    const rounds = (await request(h.http).get(G(weekly, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    expect(rounds.items[0]).toMatchObject({ number: 4, collectors: [{ name: "Musa Bello" }] });
    expect(rounds.coming[0]).toMatchObject({ number: 5, collectors: [{ name: "Ada Obi" }] });
  });

  it("cancels charges from the day a member left, and leaves past ones owed", async () => {
    const baba = (await request(h.http).get(G(weekly, "/members?q=Baba")).set(as("nkechi")).expect(200)).body.data.items[0];
    await request(h.http).patch(G(weekly, `/members/${baba.id}`)).set(as("nkechi")).send({ status: "left", leftOn: lagosDay() }).expect(200);
    const rounds = (await request(h.http).get(G(weekly, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    const today = (await request(h.http).get(G(weekly, `/rounds/${rounds.items[0].id}`)).set(as("nkechi")).expect(200)).body.data;
    expect(today.members.find((line: { name: string }) => line.name === "Baba Sule")).toMatchObject({ owedMinor: "0", cancelledReason: `Left the group on ${lagosDay()}` });
    // Last week's round is still owed.
    const arrears = (await request(h.http).get(G(weekly, "/arrears")).set(as("nkechi")).expect(200)).body.data;
    expect(arrears.items.find((item: { name: string }) => item.name === "Baba Sule")).toMatchObject({ outstandingMinor: "1000000", status: "left" });
    // Charges are never changed or deleted.
    await expect(h.client.query("UPDATE coop_obligations SET amount_minor = 1 WHERE space_id = $1", [weekly])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("DELETE FROM coop_rounds WHERE space_id = $1", [weekly])).rejects.toThrow(/cannot be changed/);
  });

  it("makes the next round on its day for active members only, under the rules then in force", async () => {
    const daily = await start("Alajo", { frequency: "daily", startOn: lagosDay(-1) }, "alajo");
    await request(h.http).post(G(daily, "/members/import")).set(as("nkechi")).send({ text: "Ada\nMusa\nKemi", joinedOn: lagosDay(-1) }).expect(201);
    const kemi = (await request(h.http).get(G(daily, "/members?q=Kemi")).set(as("nkechi")).expect(200)).body.data.items[0];
    await request(h.http).patch(G(daily, `/members/${kemi.id}`)).set(as("nkechi")).send({ status: "on_hold" }).expect(200);
    // From tomorrow, ₦1,000 a day.
    await request(h.http).post(G(daily, "/rules")).set(as("nkechi")).send({ effectiveFrom: lagosDay(1), rules: { contributionMinor: "100000", frequency: "daily", startOn: lagosDay(-1), withdrawal: { noticeDays: 0, minBalanceMinor: "0", feeMinor: "0" } } }).expect(201);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 86_400_000));
    // Tomorrow, signed in again.
    const login = await request(h.http).post("/api/v1/auth/login").send({ email: "nkechi@rounds.test", password }).expect(201);
    const rounds = (await request(h.http).get(G(daily, "/rounds")).set(auth(login.body.data.accessToken)).expect(200)).body.data;
    expect(rounds.items.map((round: { number: number; expectedMinor: string; ruleVersion: number }) => [round.number, round.expectedMinor, round.ruleVersion])).toEqual([
      [3, "200000", 2],
      [2, "1500000", 1],
      [1, "1500000", 1],
    ]);
  });

  it("uses the group's own dates for custom rounds", async () => {
    const custom = await start("Harvest thrift", { frequency: "custom", startOn: lagosDay(), customDates: [lagosDay(60), lagosDay(-3), lagosDay(30)] });
    const rounds = (await request(h.http).get(G(custom, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    expect(rounds.items.map((round: { dueOn: string }) => round.dueOn)).toEqual([lagosDay(-3)]);
    expect(rounds.coming.map((round: { number: number; dueOn: string }) => [round.number, round.dueOn])).toEqual([
      [2, lagosDay(30)],
      [3, lagosDay(60)],
    ]);
    const group = (await request(h.http).get(G(custom)).set(as("nkechi")).expect(200)).body.data;
    expect(group.rules.rules).toMatchObject({ startOn: lagosDay(-3), customDates: [lagosDay(-3), lagosDay(30), lagosDay(60)] });
    await request(h.http).post("/api/v1/groups").set(as("nkechi")).send({ name: "No dates", label: "ajo", currency: "NGN", rules: { contributionMinor: "100", frequency: "custom", startOn: lagosDay(), payoutOrder: "fixed" } }).expect(400);
    const late = await request(h.http).post(G(custom, "/rules")).set(as("nkechi")).send({ effectiveFrom: lagosDay(40), rules: { contributionMinor: "100", frequency: "custom", startOn: lagosDay(), customDates: [lagosDay(30)], payoutOrder: "fixed" } }).expect(400);
    expect(late.body.error.fieldErrors[0].field).toBe("customDates");
  });

  it("doesn't count rounds from long before the group came to Bukzora", async () => {
    const old = await start("Old esusu", { frequency: "monthly", startOn: "2024-01-15" }, "esusu");
    const rounds = (await request(h.http).get(G(old, "/rounds")).set(as("nkechi")).expect(200)).body.data;
    expect(rounds.roundsFrom >= lagosDay(-31)).toBe(true);
    expect(rounds.items.length).toBeLessThanOrEqual(2);
    // Numbers still count from the group's first round.
    for (const round of rounds.items) expect(round.number).toBeGreaterThan(30);
  });

  it("makes every group's rounds from the daily job, behind the cron secret", async () => {
    const quiet = await start("Nobody opens this", { frequency: "daily", startOn: lagosDay(-2) }, "alajo");
    expect((await h.client.query("SELECT count(*)::int AS n FROM coop_rounds WHERE space_id = $1", [quiet])).rows[0].n).toBe(0);
    await request(h.http).post("/api/internal/v1/group-rounds/run").expect(404);
    const run = await request(h.http).post("/api/internal/v1/group-rounds/run").set("x-bizora-cron", CRON).expect(200);
    expect(run.body.data.rounds).toBeGreaterThanOrEqual(3);
    expect((await h.client.query("SELECT count(*)::int AS n FROM coop_rounds WHERE space_id = $1", [quiet])).rows[0].n).toBe(3);
    const again = await request(h.http).post("/api/internal/v1/group-rounds/run").set("x-bizora-cron", CRON).expect(200);
    expect(again.body.data.rounds).toBe(0);
  });

  it("shows rounds to officers only", async () => {
    const invite = (await request(h.http).post(G(weekly, "/officers/invites")).set(as("nkechi")).send({ role: "collector" }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as("tunde")).send({ token: invite.token }).expect(201);
    await request(h.http).get(G(weekly, "/rounds")).set(as("tunde")).expect(200);
    await request(h.http).get(G(weekly, "/arrears")).set(as("tunde")).expect(200);
    await request(h.http).get(G(weekly, "/rounds")).set(as("stranger")).expect(404);
    await request(h.http).get(G(weekly, "/rounds/00000000-0000-4000-8000-000000000000")).set(as("nkechi")).expect(404);
  });
});
