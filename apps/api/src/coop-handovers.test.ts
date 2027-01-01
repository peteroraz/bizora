import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

/** Cooperatives CO6: hand-overs from collectors and the treasurer, confirmed by someone else (ADR-141). */
describe("Cooperatives CO6: hand-overs, confirmed by someone else (ADR-141)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string; email: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let group = "";
  const members: Record<string, string> = {};
  const G = (rest = "") => `/api/v1/groups/${group}${rest}`;
  const N = (naira: number) => String(naira * 100);
  const join = async (name: string, role: string) => {
    const invite = (await request(h.http).post(G("/officers/invites")).set(as("nkechi")).send({ role }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as(name)).send({ token: invite.token }).expect(201);
  };
  const collect = async (who: string, member: string, naira: number, verifier = "bola") => {
    const collection = (await request(h.http).post(G("/collections")).set(as(who)).send({ id: randomUUID(), memberId: members[member], amountMinor: N(naira), method: "cash", receivedOn: lagosDay() }).expect(201)).body.data.collection;
    if (verifier) await request(h.http).post(G(`/collections/${collection.id}/verify`)).set(as(verifier)).send({}).expect(201);
    return collection;
  };
  const hand = (who: string, body: object) => request(h.http).post(G("/handovers")).set(as(who)).send({ id: randomUUID(), handedOn: lagosDay(), ...body });
  const list = async (who: string, query = "") => (await request(h.http).get(G(`/handovers${query}`)).set(as(who)).expect(200)).body.data;
  const collectorLine = async (name: string) => (await list("nkechi")).holdings.collectors.find((item: { name: string }) => item.name === name);
  const available = async () => (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.group.rounds.numbers.available;
  /** What the ledger holds for a collector, read straight from the journal lines. */
  const ledgerFor = async (name: string) => {
    const { rows } = await h.client.query<{ total: string }>(
      `SELECT coalesce(sum(l.amount_minor), 0)::text AS total FROM coop_journal_lines l JOIN coop_accounts a ON a.id = l.account_id
       JOIN space_members sm ON sm.id = a.officer_id JOIN users u ON u.id = sm.user_id WHERE a.space_id = $1 AND u.display_name = $2`,
      [group, name],
    );
    return rows[0]!.total;
  };
  /** What the records say a collector holds: verified cash they took, less confirmed hand-overs. */
  const recordsFor = async (name: string) => {
    const { rows } = await h.client.query<{ total: string }>(
      `SELECT ((SELECT coalesce(sum(c.amount_minor), 0) FROM coop_collections c WHERE c.space_id = $1 AND c.status = 'verified' AND c.holder_officer_id = sm.id)
        - (SELECT coalesce(sum(x.amount_minor), 0) FROM coop_handovers x WHERE x.space_id = $1 AND x.status = 'confirmed' AND x.from_officer_id = sm.id))::text AS total
       FROM space_members sm JOIN users u ON u.id = sm.user_id WHERE sm.space_id = $1 AND u.display_name = $2`,
      [group, name],
    );
    return rows[0]!.total;
  };

  beforeAll(async () => {
    h = await boot();
    for (const name of ["nkechi", "bola", "tunde", "kola", "chidi", "sade"]) {
      const email = `${name}@handovers.test`;
      const response = await request(h.http).post("/api/v1/auth/register").send({ email, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken, email };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people.nkechi!.id]);
    group = (
      await request(h.http)
        .post("/api/v1/groups")
        .set(as("nkechi"))
        .send({ name: "Oja ajo", label: "ajo", currency: "NGN", rules: { contributionMinor: N(5000), frequency: "weekly", startOn: lagosDay(-7), payoutOrder: "fixed" } })
        .expect(201)
    ).body.data.group.id;
    await request(h.http).post(G("/members/import")).set(as("nkechi")).send({ text: "Ada Obi\nMusa Bello\nKemi Ade", joinedOn: lagosDay(-7) }).expect(201);
    for (const member of (await request(h.http).get(G("/members")).set(as("nkechi")).expect(200)).body.data.items) members[member.name.split(" ")[0]] = member.id;
    await join("bola", "treasurer");
    await join("tunde", "collector");
    await join("kola", "collector");
    await join("chidi", "chairman");
    await join("sade", "secretary");
  });

  afterAll(async () => {
    await h.close();
  });

  it("shows what each collector holds: verified, and still to check", async () => {
    await collect("tunde", "Ada", 5000);
    await collect("tunde", "Musa", 5000);
    await collect("tunde", "Kemi", 2000, "");
    await collect("kola", "Ada", 3000);
    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(10000), toCheckMinor: N(2000), holdingMinor: N(12000), stillCollector: true });
    expect(await collectorLine("kola")).toMatchObject({ ledgerMinor: N(3000), holdingMinor: N(3000) });
    const view = await list("nkechi");
    expect(view.holdings.treasurer).toMatchObject({ holdingMinor: "0" });
    expect(view.mine).toEqual({ from: "treasurer", holdingMinor: "0" });
  });

  it("lets collectors hand over only their own cash, and never more than the records say they hold", async () => {
    expect((await hand("tunde", { from: "collector", to: "treasurer", amountMinor: N(12001) }).expect(400)).body.error.fieldErrors[0].field).toBe("amountMinor");
    await hand("tunde", { from: "treasurer", to: "bank", amountMinor: N(100) }).expect(400);
    await hand("bola", { from: "collector", to: "treasurer", amountMinor: N(100) }).expect(400);
    await hand("bola", { from: "treasurer", to: "treasurer", amountMinor: N(100) }).expect(400);
    await hand("sade", { from: "collector", to: "treasurer", amountMinor: N(100) }).expect(403);
    await hand("tunde", { from: "collector", to: "treasurer", amountMinor: N(100), handedOn: lagosDay(2) }).expect(400);
    // The treasurer holds nothing yet.
    await hand("bola", { from: "treasurer", to: "bank", amountMinor: N(100) }).expect(400);

    const handed = (await hand("tunde", { from: "collector", to: "treasurer", amountMinor: N(8000), reference: "Evening count" }).expect(201)).body.data.handover;
    expect(handed).toMatchObject({ status: "reported", from: "collector", to: "treasurer", collector: { name: "tunde" }, mine: true, reference: "Evening count" });
    // Waiting: nothing moves in the ledger, but what Tunde holds by the records drops.
    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(10000), goingMinor: N(8000), holdingMinor: N(4000) });
    expect((await list("nkechi")).holdings.treasurer).toMatchObject({ ledgerMinor: "0", comingMinor: N(8000), holdingMinor: N(8000) });
    expect(await available()).toMatchObject({ collectorsMinor: N(13000), treasurerMinor: "0" });
    await hand("tunde", { from: "collector", to: "bank", amountMinor: N(4001) }).expect(400);
    const group = (await request(h.http).get(G()).set(as("bola")).expect(200)).body.data.group.rounds.numbers;
    expect(group.handovers).toEqual({ waiting: 1, waitingMinor: N(8000) });

    // Those who can confirm it are told; the collector, the other collector and the secretary aren't.
    for (const who of ["nkechi", "bola", "chidi"]) {
      const kinds = (await request(h.http).get("/api/v1/me/notifications").set(as(who)).expect(200)).body.data.items.map((item: { kind: string }) => item.kind);
      expect(kinds).toContain("handover.reported");
    }
    for (const who of ["tunde", "kola", "sade"]) {
      const kinds = (await request(h.http).get("/api/v1/me/notifications").set(as(who)).expect(200)).body.data.items.map((item: { kind: string }) => item.kind);
      expect(kinds).not.toContain("handover.reported");
    }
  });

  it("is confirmed by someone else, once, and then the collector's balance equals the ledger", async () => {
    const [waiting] = (await list("bola", "?status=reported")).items;
    await request(h.http).post(G(`/handovers/${waiting.id}/confirm`)).set(as("tunde")).send({}).expect(403);
    const confirmed = await request(h.http).post(G(`/handovers/${waiting.id}/confirm`)).set(as("bola")).send({}).expect(201);
    expect(confirmed.body.data).toMatchObject({ replayed: false, handover: { status: "confirmed", checkedBy: "bola" } });
    expect((await request(h.http).post(G(`/handovers/${waiting.id}/confirm`)).set(as("bola")).send({}).expect(201)).body.data.replayed).toBe(true);
    await request(h.http).post(G(`/handovers/${waiting.id}/confirm`)).set(as("chidi")).send({}).expect(409);

    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(2000), goingMinor: "0", holdingMinor: N(4000) });
    expect(await ledgerFor("tunde")).toBe(N(2000));
    expect(await recordsFor("tunde")).toBe(N(2000));
    expect(await ledgerFor("kola")).toBe(await recordsFor("kola"));
    expect(await available()).toMatchObject({ treasurerMinor: N(8000), collectorsMinor: N(5000), totalMinor: N(13000) });
  });

  it("waits for the contributions to be checked before the money moves", async () => {
    // Tunde holds ₦2,000 checked and ₦2,000 still to check: he hands over ₦3,000.
    const handed = (await hand("tunde", { from: "collector", to: "treasurer", amountMinor: N(3000) }).expect(201)).body.data.handover;
    expect((await request(h.http).post(G(`/handovers/${handed.id}/confirm`)).set(as("bola")).send({}).expect(409)).body.error.code).toBe("NOT_CHECKED_YET");
    const [kemi] = (await request(h.http).get(G("/collections?status=reported")).set(as("bola")).expect(200)).body.data.items;
    await request(h.http).post(G(`/collections/${kemi.id}/verify`)).set(as("bola")).send({}).expect(201);
    await request(h.http).post(G(`/handovers/${handed.id}/confirm`)).set(as("bola")).send({}).expect(201);
    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(1000), toCheckMinor: "0", holdingMinor: N(1000) });
    expect(await ledgerFor("tunde")).toBe(await recordsFor("tunde"));
    // The treasurer now holds ₦11,000 and hands ₦8,000 of it to the bank below.
  });

  it("lets the treasurer pay their cash into the bank, confirmed by someone else", async () => {
    const deposit = (await hand("bola", { from: "treasurer", to: "bank", amountMinor: N(8000) }).expect(201)).body.data.handover;
    expect(deposit).toMatchObject({ from: "treasurer", collector: null, to: "bank" });
    await request(h.http).post(G(`/handovers/${deposit.id}/confirm`)).set(as("bola")).send({}).expect(403);
    // Even past the API, the database refuses it.
    await expect(h.client.query("UPDATE coop_handovers SET status = 'confirmed', confirmed_by_user_id = reported_by_user_id, confirmed_at = now() WHERE id = $1", [deposit.id])).rejects.toThrow(/check/i);
    await request(h.http).post(G(`/handovers/${deposit.id}/confirm`)).set(as("nkechi")).send({}).expect(201);
    expect(await available()).toMatchObject({ bankMinor: N(8000), treasurerMinor: N(3000) });
  });

  it("rejects with a reason, moves nothing, and tells whoever recorded it", async () => {
    const wrong = (await hand("tunde", { from: "collector", to: "bank", amountMinor: N(1000) }).expect(201)).body.data.handover;
    await request(h.http).post(G(`/handovers/${wrong.id}/reject`)).set(as("chidi")).send({}).expect(400);
    const rejected = await request(h.http).post(G(`/handovers/${wrong.id}/reject`)).set(as("chidi")).send({ reason: "Not in the bank statement" }).expect(201);
    expect(rejected.body.data.handover).toMatchObject({ status: "rejected", rejectReason: "Not in the bank statement", checkedBy: "chidi" });
    await request(h.http).post(G(`/handovers/${wrong.id}/confirm`)).set(as("bola")).send({}).expect(409);
    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(1000), holdingMinor: N(1000) });
    const notice = (await request(h.http).get("/api/v1/me/notifications").set(as("tunde")).expect(200)).body.data.items.find((item: { kind: string }) => item.kind === "handover.rejected");
    expect(notice).toMatchObject({ actorName: "chidi", data: { summary: "Not in the bank statement" } });
  });

  it("saves an offline hand-over once however often it is sent, and refuses the id for a different one", async () => {
    const record = { id: randomUUID(), from: "collector", to: "treasurer", amountMinor: N(1000), handedOn: lagosDay() };
    const first = await request(h.http).post(G("/handovers")).set(as("kola")).send(record).expect(201);
    const again = await request(h.http).post(G("/handovers")).set(as("kola")).send(record).expect(201);
    expect(again.body.data).toMatchObject({ replayed: true, handover: { id: first.body.data.handover.id } });
    await request(h.http).post(G("/handovers")).set(as("kola")).send({ ...record, amountMinor: N(1001) }).expect(409);
    await request(h.http).post(G("/handovers")).set(as("tunde")).send(record).expect(409);
  });

  it("shows a collector only their own hand-overs and money", async () => {
    const tunde = await list("tunde");
    expect(tunde.holdings.collectors.map((item: { name: string }) => item.name)).toEqual(["tunde"]);
    expect(tunde.holdings.treasurer).toBeNull();
    expect(tunde.items.every((item: { collector: { name: string } | null }) => item.collector?.name === "tunde")).toBe(true);
    expect(tunde.mine).toEqual({ from: "collector", holdingMinor: N(1000) });
    expect(tunde.counts.reported).toBe(0);
    const everyone = await list("sade");
    expect(everyone.holdings.collectors.map((item: { name: string }) => item.name).sort()).toEqual(["kola", "tunde"]);
    expect(everyone.mine).toBeNull();
  });

  it("undoes a confirmed hand-over with a reason, once the money is still where it went", async () => {
    const [toTreasurer] = (await list("nkechi", "?status=confirmed")).items.filter((item: { to: string; amountMinor: string }) => item.to === "treasurer" && item.amountMinor === N(8000));
    const [toBank] = (await list("nkechi", "?status=confirmed")).items.filter((item: { to: string }) => item.to === "bank");
    await request(h.http).post(G(`/handovers/${toTreasurer.id}/reverse`)).set(as("nkechi")).send({}).expect(400);
    // The treasurer already paid it into the bank: that comes back first.
    await request(h.http).post(G(`/handovers/${toTreasurer.id}/reverse`)).set(as("nkechi")).send({ reason: "Counted wrong" }).expect(409);
    await request(h.http).post(G(`/handovers/${toBank.id}/reverse`)).set(as("chidi")).send({ reason: "Deposit slip was for another group" }).expect(201);
    const undone = await request(h.http).post(G(`/handovers/${toTreasurer.id}/reverse`)).set(as("nkechi")).send({ reason: "Counted wrong" }).expect(201);
    expect(undone.body.data).toMatchObject({ state: "reversed", handover: { status: "reversed", reversal: { reason: "Counted wrong" } } });
    expect(await collectorLine("tunde")).toMatchObject({ ledgerMinor: N(9000) });
    expect(await ledgerFor("tunde")).toBe(await recordsFor("tunde"));
    expect(await available()).toMatchObject({ bankMinor: "0", treasurerMinor: N(3000), collectorsMinor: N(12000) });
    expect((await request(h.http).post(G(`/handovers/${toTreasurer.id}/reverse`)).set(as("nkechi")).send({ reason: "again" }).expect(201)).body.data.state).toBe("reversed");
  });

  it("needs a second person to undo when the rules ask for two approvers", async () => {
    const rules = (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.rules.rules;
    await request(h.http).post(G("/rules")).set(as("nkechi")).send({ effectiveFrom: lagosDay(), rules: { ...rules, approvals: { payouts: 1, withdrawals: 1, corrections: 2 } } }).expect(201);
    const handed = (await hand("tunde", { from: "collector", to: "treasurer", amountMinor: N(500) }).expect(201)).body.data.handover;
    await request(h.http).post(G(`/handovers/${handed.id}/confirm`)).set(as("bola")).send({}).expect(201);
    const asked = await request(h.http).post(G(`/handovers/${handed.id}/reverse`)).set(as("bola")).send({ reason: "Wrong collector" }).expect(201);
    expect(asked.body.data).toMatchObject({ state: "requested", handover: { status: "confirmed", reversal: { requestedBy: "bola" } } });
    await request(h.http).post(G(`/handovers/${handed.id}/reverse`)).set(as("bola")).send({}).expect(403);
    expect((await request(h.http).post(G(`/handovers/${handed.id}/reverse`)).set(as("chidi")).send({}).expect(201)).body.data.state).toBe("reversed");
  });

  it("keeps hand-overs in their own group, and what they recorded never changes", async () => {
    await request(h.http).post(G(`/handovers/${randomUUID()}/confirm`)).set(as("tunde")).send({}).expect(403);
    await request(h.http).post(G(`/handovers/${randomUUID()}/confirm`)).set(as("bola")).send({}).expect(404);
    await request(h.http).post(G("/handovers/not-an-id/reject")).set(as("bola")).send({ reason: "nope" }).expect(404);
    await expect(h.client.query("DELETE FROM coop_handovers WHERE space_id = $1", [group])).rejects.toThrow(/cannot be deleted/);
    await expect(h.client.query("UPDATE coop_handovers SET amount_minor = 1 WHERE space_id = $1", [group])).rejects.toThrow(/cannot be changed/);
  });
});
