import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

type ToAdd = { name: string; roundNumber: number; memberId: string; roundId: string; waiting: boolean; penaltyMinor: string };
type Penalty = { id: string; member: { name: string }; round: { number: number }; status: string; dueMinor: string; paidMinor: string; waiver: { status: string; requestedBy: string } | null };

/** Cooperatives: penalties as charges (ADR-137). */
describe("Cooperatives: penalties as charges (ADR-137)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let group = "";
  const members: Record<string, string> = {};
  const G = (rest = "") => `/api/v1/groups/${group}${rest}`;
  const N = (naira: number) => String(naira * 100);
  const pay = (who: string, member: string, naira: number, extra: object = {}) =>
    request(h.http).post(G("/collections")).set(as(who)).send({ id: randomUUID(), memberId: members[member], amountMinor: N(naira), method: "cash", receivedOn: lagosDay(), ...extra });
  const paid = async (member: string, naira: number, extra: object = {}) => {
    const reported = (await pay("tunde", member, naira, extra).expect(201)).body.data.collection;
    await request(h.http).post(G(`/collections/${reported.id}/verify`)).set(as("bola")).send({}).expect(201);
    return reported.id as string;
  };
  const join = async (name: string, role: string) => {
    const invite = (await request(h.http).post(G("/officers/invites")).set(as("nkechi")).send({ role }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as(name)).send({ token: invite.token }).expect(201);
  };
  const penalties = async (who = "nkechi", query = "") => (await request(h.http).get(G(`/penalties${query}`)).set(as(who)).expect(200)).body.data;
  const find = async (name: string, round: number) => ((await penalties()).items as Penalty[]).find((item) => item.member.name.startsWith(name) && item.round.number === round)!;
  const penaltyIncome = async () => {
    const { rows } = await h.client.query<{ total: string }>(
      "SELECT coalesce(-sum(l.amount_minor), 0)::text AS total FROM coop_journal_lines l JOIN coop_accounts a ON a.id = l.account_id WHERE a.space_id = $1 AND a.code = 'penalties'",
      [group],
    );
    return rows[0]!.total;
  };

  beforeAll(async () => {
    h = await boot();
    for (const name of ["nkechi", "bola", "tunde", "chidi", "sade"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@penalties.test`, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people.nkechi!.id]);
    // A weekly ajo of ₦5,000 with a ₦500 penalty after 2 days of grace. Rounds 1 and 2 have passed; round 3 is today.
    group = (
      await request(h.http)
        .post("/api/v1/groups")
        .set(as("nkechi"))
        .send({
          name: "Penalty ajo",
          label: "ajo",
          currency: "NGN",
          rules: { contributionMinor: N(5000), frequency: "weekly", startOn: lagosDay(-14), payoutOrder: "fixed", penalty: { amountMinor: N(500), graceDays: 2 } },
        })
        .expect(201)
    ).body.data.group.id;
    await request(h.http).post(G("/members/import")).set(as("nkechi")).send({ text: "Ada Obi\nMusa Bello\nKemi Ade", joinedOn: lagosDay(-14) }).expect(201);
    for (const member of (await request(h.http).get(G("/members")).set(as("nkechi")).expect(200)).body.data.items) members[member.name.split(" ")[0]] = member.id;
    await join("bola", "treasurer");
    await join("tunde", "collector");
    await join("sade", "secretary");
    // Ada paid round 1 within the grace days (it was checked only today). Musa paid round 1 late. Kemi's money waits to be checked.
    await paid("Ada", 5000, { receivedOn: lagosDay(-13) });
    await paid("Musa", 5000);
    await pay("tunde", "Kemi", 5000).expect(201);
  });

  afterAll(async () => {
    await h.close();
  });

  it("lists rounds not paid by the end of the grace days, going by the day the money was received", async () => {
    const data = await penalties("tunde");
    expect(data.rules).toEqual({ amountMinor: N(500), graceDays: 2 });
    const late = (data.toAdd as ToAdd[]).map((row) => `${row.name.split(" ")[0]} ${row.roundNumber}${row.waiting ? " waiting" : ""}`);
    // Ada paid round 1 in time; Musa paid it late, so he is still on the list. Round 3 is today: not late yet.
    expect(late).toEqual(["Musa 1", "Kemi 1 waiting", "Ada 2", "Musa 2", "Kemi 2 waiting"]);
    expect(data.totals).toMatchObject({ toAdd: 3, owed: 0, owedMinor: "0" });
    expect(data.items).toEqual([]);
    // Nothing is added by itself.
    expect((await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.group.rounds.numbers.penalties).toEqual({ owedMinor: "0", owed: 0, toAdd: 3 });
  });

  it("is added only by those who check money, at the rules' amount, once, and never hidden in the five numbers", async () => {
    const before = (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.group.rounds.numbers;
    const toAdd = (await penalties()).toAdd as ToAdd[];
    const items = toAdd.map((row) => ({ memberId: row.memberId, roundId: row.roundId }));
    await request(h.http).post(G("/penalties")).set(as("tunde")).send({ items }).expect(403);
    await request(h.http).post(G("/penalties")).set(as("sade")).send({ items }).expect(403);
    await request(h.http).post(G("/penalties")).set(as("bola")).send({ items: [] }).expect(400);

    const added = (await request(h.http).post(G("/penalties")).set(as("bola")).send({ items }).expect(201)).body.data;
    expect(added.added).toHaveLength(3);
    expect(added.added.every((item: { amountMinor: string }) => item.amountMinor === N(500))).toBe(true);
    expect(added.skipped.map((item: { why: string }) => item.why)).toEqual(["waiting", "waiting"]);
    // Sending the same again adds none.
    const again = (await request(h.http).post(G("/penalties")).set(as("nkechi")).send({ items }).expect(201)).body.data;
    expect(again.added).toEqual([]);
    expect(again.skipped.map((item: { why: string }) => item.why).sort()).toEqual(["not_late", "not_late", "not_late", "waiting", "waiting"]);

    const after = (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.group.rounds.numbers;
    expect(after.penalties).toEqual({ owedMinor: N(1500), owed: 3, toAdd: 0 });
    // The five numbers are contributions only.
    expect({ ...after, penalties: null, available: null }).toEqual({ ...before, penalties: null, available: null });
    expect((await request(h.http).get(G(`/members/${members.Musa}`)).set(as("nkechi")).expect(200)).body.data.rounds.penaltiesOwedMinor).toBe(N(1000));
    const list = await penalties();
    expect(list.totals).toMatchObject({ owed: 3, owedMinor: N(1500) });
    expect(list.items.every((item: Penalty) => item.status === "owed")).toBe(true);
  });

  it("is paid after the member's rounds, or first when the money was recorded for it; the money is the group's penalty income", async () => {
    // Musa owes rounds 2 and 3, and two penalties. ₦5,500 pays round 2 and ₦500 of round 3: no penalty.
    await paid("Musa", 5500);
    expect((await find("Musa", 1)).status).toBe("owed");
    expect(await penaltyIncome()).toBe("0");
    // ₦500 recorded for the penalty pays the oldest penalty first.
    const collection = (await pay("tunde", "Musa", 500, { pays: "penalties" }).expect(201)).body.data.collection;
    expect(collection.pays).toBe("penalties");
    await request(h.http).post(G(`/collections/${collection.id}/verify`)).set(as("bola")).send({}).expect(201);
    expect(await find("Musa", 1)).toMatchObject({ status: "paid", paidMinor: N(500), dueMinor: "0" });
    expect((await find("Musa", 2)).status).toBe("owed");
    expect(await penaltyIncome()).toBe(N(500));

    // More than is owed: rounds, then penalties, then ahead.
    const ada = await paid("Ada", 20000);
    expect((await find("Ada", 2)).status).toBe("paid");
    const rounds = (await request(h.http).get(G(`/members/${members.Ada}`)).set(as("nkechi")).expect(200)).body.data.rounds;
    expect(rounds).toMatchObject({ outstandingMinor: "0", aheadMinor: N(9500), penaltiesOwedMinor: "0" });
    expect(await penaltyIncome()).toBe(N(1000));

    // Undoing that money puts the penalty back, and takes it out of the income.
    await request(h.http).post(G(`/collections/${ada}/reverse`)).set(as("bola")).send({ reason: "Counted twice" }).expect(201);
    expect((await find("Ada", 2)).status).toBe("owed");
    expect(await penaltyIncome()).toBe(N(500));
  });

  it("is waived with a reason; the penalty stays on record, and a paid one can't be waived", async () => {
    const musa = await find("Musa", 2);
    await request(h.http).post(G(`/penalties/${musa.id}/waive`)).set(as("tunde")).send({ reason: "Sick" }).expect(403);
    await request(h.http).post(G(`/penalties/${musa.id}/waive`)).set(as("bola")).send({}).expect(400);
    const waived = (await request(h.http).post(G(`/penalties/${musa.id}/waive`)).set(as("bola")).send({ reason: "He was in hospital" }).expect(201)).body.data;
    expect(waived).toMatchObject({ state: "waived", penalty: { status: "waived", dueMinor: "0", waiver: { status: "waived", requestedBy: "bola" } } });
    // Again: nothing more happens.
    expect((await request(h.http).post(G(`/penalties/${musa.id}/waive`)).set(as("bola")).send({ reason: "again" }).expect(201)).body.data.state).toBe("waived");
    expect((await request(h.http).get(G(`/members/${members.Musa}`)).set(as("nkechi")).expect(200)).body.data.rounds.penaltiesOwedMinor).toBe("0");
    const paidOne = await find("Musa", 1);
    expect((await request(h.http).post(G(`/penalties/${paidOne.id}/waive`)).set(as("bola")).send({ reason: "Kind" }).expect(409)).body.error.code).toBe("CONFLICT");
    const { rows } = await h.client.query("SELECT amount_minor::text, reason FROM coop_obligations WHERE cancels_obligation_id = $1", [musa.id]);
    expect(rows).toEqual([{ amount_minor: `-${N(500)}`, reason: "Waived: He was in hospital" }]);
  });

  it("needs someone else to agree when the rules want two approvers, and a request can be declined", async () => {
    await join("chidi", "chairman");
    const rules = (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.rules.rules;
    await request(h.http).post(G("/rules")).set(as("nkechi")).send({ effectiveFrom: lagosDay(), rules: { ...rules, approvals: { payouts: 1, withdrawals: 1, corrections: 2 } } }).expect(201);
    // Kemi's waiting money is checked: it came today, so her rounds 1 and 2 are late and can have penalties.
    const [kemiMoney] = (await request(h.http).get(G("/collections?status=reported")).set(as("bola")).expect(200)).body.data.items;
    await request(h.http).post(G(`/collections/${kemiMoney.id}/verify`)).set(as("bola")).send({}).expect(201);
    const kemi = ((await penalties()).toAdd as ToAdd[]).filter((row) => row.name.startsWith("Kemi"));
    expect(kemi.map((row) => [row.roundNumber, row.waiting])).toEqual([
      [1, false],
      [2, false],
    ]);
    await request(h.http).post(G("/penalties")).set(as("chidi")).send({ items: kemi.map((row) => ({ memberId: row.memberId, roundId: row.roundId })) }).expect(201);

    const penalty = await find("Kemi", 2);
    const asked = (await request(h.http).post(G(`/penalties/${penalty.id}/waive`)).set(as("bola")).send({ reason: "First time late" }).expect(201)).body.data;
    expect(asked).toMatchObject({ state: "requested", penalty: { status: "owed", waiver: { status: "requested", requestedBy: "bola", byMe: true } } });
    await request(h.http).post(G(`/penalties/${penalty.id}/waive`)).set(as("bola")).send({}).expect(403);
    expect((await penalties()).totals.waiverAsked).toBe(1);

    const declined = (await request(h.http).post(G(`/penalties/${penalty.id}/decline`)).set(as("chidi")).send({}).expect(201)).body.data;
    expect(declined.penalty).toMatchObject({ status: "owed", waiver: null });
    await request(h.http).post(G(`/penalties/${penalty.id}/decline`)).set(as("chidi")).send({}).expect(409);

    await request(h.http).post(G(`/penalties/${penalty.id}/waive`)).set(as("bola")).send({ reason: "Asked again: first time late" }).expect(201);
    const done = (await request(h.http).post(G(`/penalties/${penalty.id}/waive`)).set(as("chidi")).send({}).expect(201)).body.data;
    expect(done).toMatchObject({ state: "waived", penalty: { status: "waived", waiver: { status: "waived", requestedBy: "bola", decidedBy: "chidi" } } });
  });

  it("keeps penalties and waivers in their own group, and unchanged", async () => {
    await request(h.http).post(G(`/penalties/${randomUUID()}/waive`)).set(as("bola")).send({ reason: "Gone" }).expect(404);
    await request(h.http).post(G(`/penalties/not-an-id/decline`)).set(as("bola")).send({}).expect(404);
    await expect(h.client.query("DELETE FROM coop_waivers WHERE space_id = $1", [group])).rejects.toThrow(/cannot be deleted/);
    await expect(h.client.query("UPDATE coop_waivers SET reason = 'x' WHERE space_id = $1", [group])).rejects.toThrow(/cannot be changed/);
    await expect(h.client.query("UPDATE coop_obligations SET amount_minor = 1 WHERE space_id = $1 AND kind = 'penalty'", [group])).rejects.toThrow(/cannot be changed/);
  });
});

