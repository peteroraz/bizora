import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));

/** Cooperatives CO5: recording contributions and checking them (ADR-136). */
describe("Cooperatives CO5: contributions, checked by someone else (ADR-136)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string; email: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let group = "";
  const members: Record<string, string> = {};
  const G = (rest = "") => `/api/v1/groups/${group}${rest}`;
  const N = (naira: number) => String(naira * 100);
  const pay = (who: string, member: string, naira: number, extra: object = {}) =>
    request(h.http).post(G("/collections")).set(as(who)).send({ id: randomUUID(), memberId: members[member], amountMinor: N(naira), method: "cash", receivedOn: lagosDay(), ...extra });
  const join = async (name: string, role: string) => {
    const invite = (await request(h.http).post(G("/officers/invites")).set(as("nkechi")).send({ role }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as(name)).send({ token: invite.token }).expect(201);
  };
  const numbers = async () => (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.group.rounds.numbers;
  const owed = async (member: string) => (await request(h.http).get(G(`/members/${members[member]}`)).set(as("nkechi")).expect(200)).body.data.rounds;

  beforeAll(async () => {
    h = await boot();
    for (const name of ["nkechi", "bola", "tunde", "chidi", "sade"]) {
      const email = `${name}@collections.test`;
      const response = await request(h.http).post("/api/v1/auth/register").send({ email, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken, email };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people.nkechi!.id]);
    // A weekly ajo of ₦5,000 that started two weeks ago: rounds 1, 2 and 3 (today).
    group = (
      await request(h.http)
        .post("/api/v1/groups")
        .set(as("nkechi"))
        .send({ name: "Line 4 ajo", label: "ajo", currency: "NGN", rules: { contributionMinor: N(5000), frequency: "weekly", startOn: lagosDay(-14), payoutOrder: "fixed" } })
        .expect(201)
    ).body.data.group.id;
    await request(h.http).post(G("/members/import")).set(as("nkechi")).send({ text: "Ada Obi\nMusa Bello\nKemi Ade", joinedOn: lagosDay(-14) }).expect(201);
    for (const member of (await request(h.http).get(G("/members")).set(as("nkechi")).expect(200)).body.data.items) members[member.name.split(" ")[0]] = member.id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await h.close();
  });

  it("records nothing until the group has a treasurer or chairman, and only collectors, treasurers and owners record", async () => {
    expect((await pay("nkechi", "Ada", 5000).expect(409)).body.error.code).toBe("NEEDS_SECOND_OFFICER");
    await join("bola", "treasurer");
    await join("tunde", "collector");
    await join("sade", "secretary");
    await pay("sade", "Ada", 5000).expect(403);
  });

  it("keeps reported money out of the books, and nobody checks their own", async () => {
    const reported = (await pay("tunde", "Ada", 5000).expect(201)).body.data.collection;
    expect(reported).toMatchObject({ status: "reported", heldBy: "collector", mine: true, member: { name: "Ada Obi" } });
    // Reported counts on its own; nothing paid or held yet.
    expect(await numbers()).toMatchObject({ reportedMinor: N(5000), verifiedMinor: "0", available: { totalMinor: "0" } });
    expect((await owed("Ada")).outstandingMinor).toBe(N(15000));

    expect((await request(h.http).post(G(`/collections/${reported.id}/verify`)).set(as("tunde")).send({}).expect(403)).body.error.code).toBe("SPACE_FORBIDDEN");
    // The treasurer's own record: someone else (the owner) checks it.
    const own = (await pay("bola", "Musa", 5000, { method: "transfer" }).expect(201)).body.data.collection;
    expect(own.heldBy).toBe("bank");
    await request(h.http).post(G(`/collections/${own.id}/verify`)).set(as("bola")).send({}).expect(403);
    // Even past the API, the database refuses it.
    await expect(h.client.query("UPDATE coop_collections SET status = 'verified', verified_by_user_id = reported_by_user_id, verified_at = now() WHERE id = $1", [own.id])).rejects.toThrow(/check/i);
    await request(h.http).post(G(`/collections/${own.id}/verify`)).set(as("nkechi")).send({}).expect(201);
  });

  it("verifies once: pays the oldest round and puts the money where it is held", async () => {
    const [ada] = (await request(h.http).get(G("/collections?status=reported")).set(as("bola")).expect(200)).body.data.items;
    const first = await request(h.http).post(G(`/collections/${ada.id}/verify`)).set(as("bola")).send({}).expect(201);
    expect(first.body.data).toMatchObject({ replayed: false, collection: { status: "verified", checkedBy: "bola" } });
    const again = await request(h.http).post(G(`/collections/${ada.id}/verify`)).set(as("bola")).send({}).expect(201);
    expect(again.body.data.replayed).toBe(true);
    await request(h.http).post(G(`/collections/${ada.id}/verify`)).set(as("nkechi")).send({}).expect(409);

    const n = await numbers();
    expect(n).toMatchObject({ reportedMinor: "0", verifiedMinor: N(10000), available: { totalMinor: N(10000), bankMinor: N(5000), collectorsMinor: N(5000) } });
    expect(n.expectedMinor).toBe(N(45000));
    expect(n.outstandingMinor).toBe(N(35000));
    expect(await owed("Ada")).toMatchObject({ expectedMinor: N(15000), verifiedMinor: N(5000), outstandingMinor: N(10000) });
    // Round 1 is paid for Ada; she still owes rounds 2 and 3.
    const rounds = (await request(h.http).get(G("/rounds")).set(as("nkechi")).expect(200)).body.data.items;
    expect(rounds.find((round: { number: number }) => round.number === 1)).toMatchObject({ paidMinor: N(10000), membersOwing: 1 });
    const arrears = (await request(h.http).get(G("/arrears")).set(as("nkechi")).expect(200)).body.data.items;
    expect(arrears.find((item: { name: string }) => item.name === "Ada Obi")).toMatchObject({ outstandingMinor: N(5000), rounds: 1 });
  });

  it("rejects with a reason, posts nothing, and tells whoever recorded it", async () => {
    const wrong = (await pay("tunde", "Kemi", 2000).expect(201)).body.data.collection;
    await request(h.http).post(G(`/collections/${wrong.id}/reject`)).set(as("bola")).send({}).expect(400);
    const rejected = await request(h.http).post(G(`/collections/${wrong.id}/reject`)).set(as("bola")).send({ reason: "Kemi paid Musa's share" }).expect(201);
    expect(rejected.body.data.collection).toMatchObject({ status: "rejected", rejectReason: "Kemi paid Musa's share" });
    await request(h.http).post(G(`/collections/${wrong.id}/verify`)).set(as("nkechi")).send({}).expect(409);
    expect((await numbers()).available.totalMinor).toBe(N(10000));
    const notice = (await request(h.http).get("/api/v1/me/notifications").set(as("tunde")).expect(200)).body.data.items.find((item: { kind: string }) => item.kind === "collection.rejected");
    expect(notice).toMatchObject({ actorName: "bola", data: { summary: "Kemi Ade: Kemi paid Musa's share" } });
  });

  it("saves an offline record once however often it is sent, and refuses the id for a different record", async () => {
    const record = { id: randomUUID(), memberId: members.Kemi, amountMinor: N(3000), method: "cash", receivedOn: lagosDay(-1), reference: "Market, row 3" };
    const first = await request(h.http).post(G("/collections")).set(as("tunde")).send(record).expect(201);
    const again = await request(h.http).post(G("/collections")).set(as("tunde")).send(record).expect(201);
    expect(again.body.data).toMatchObject({ replayed: true, collection: { id: first.body.data.collection.id } });
    await request(h.http).post(G("/collections")).set(as("tunde")).send({ ...record, amountMinor: N(3001) }).expect(409);
    await request(h.http).post(G("/collections")).set(as("tunde")).send({ ...record, id: randomUUID(), receivedOn: lagosDay(2) }).expect(400);
    await request(h.http).post(G("/collections")).set(as("bola")).send({ ...record, id: randomUUID(), heldBy: "collector" }).expect(400);
  });

  it("pays part of a round, chosen rounds first, and pays ahead what is left", async () => {
    // Kemi's ₦3,000 pays part of round 1.
    const part = (await request(h.http).get(G("/collections?status=reported")).set(as("bola")).expect(200)).body.data.items.find((item: { member: { name: string } }) => item.member.name === "Kemi Ade");
    await request(h.http).post(G(`/collections/${part.id}/verify`)).set(as("bola")).send({}).expect(201);
    expect(await owed("Kemi")).toMatchObject({ verifiedMinor: N(3000), outstandingMinor: N(12000) });

    // Musa pays round 3 first (he chose it), then the oldest: ₦12,000 covers round 3, then round 2 (round 1 was paid).
    const rounds = (await request(h.http).get(G("/rounds")).set(as("nkechi")).expect(200)).body.data.items;
    const round3 = rounds.find((round: { number: number }) => round.number === 3);
    const lump = (await pay("tunde", "Musa", 12000).expect(201)).body.data.collection;
    await request(h.http).post(G(`/collections/${lump.id}/verify`)).set(as("bola")).send({ rounds: [round3.id] }).expect(201);
    const musa = await owed("Musa");
    // ₦5,000 + ₦12,000 = ₦17,000 against ₦15,000 expected: everything paid, ₦2,000 ahead.
    expect(musa).toMatchObject({ verifiedMinor: N(17000), outstandingMinor: "0", aheadMinor: N(2000) });
    const round3Lines = (await request(h.http).get(G(`/rounds/${round3.id}`)).set(as("nkechi")).expect(200)).body.data.members;
    expect(round3Lines.find((line: { name: string }) => line.name === "Musa Bello")).toMatchObject({ paidMinor: N(5000), outstandingMinor: "0" });
    // A round the member doesn't owe can't be chosen.
    const other = (await pay("tunde", "Musa", 100).expect(201)).body.data.collection;
    await request(h.http).post(G(`/collections/${other.id}/verify`)).set(as("bola")).send({ rounds: [round3.id] }).expect(400);
  });

  it("uses money paid ahead for the next round when it is made", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 7 * 86_400_000));
    const login = await request(h.http).post("/api/v1/auth/login").send({ email: people.nkechi!.email, password }).expect(201);
    const musa = (await request(h.http).get(G(`/members/${members.Musa}`)).set(auth(login.body.data.accessToken)).expect(200)).body.data.rounds;
    // Round 4 (₦5,000): ₦2,000 from what he paid ahead, ₦3,000 still to pay.
    expect(musa).toMatchObject({ expectedMinor: N(20000), outstandingMinor: N(3000), aheadMinor: "0" });
  });

  it("undoes a verified collection with a reason: the money and the rounds go back, the record stays", async () => {
    const before = await numbers();
    const kemi = (await request(h.http).get(G("/collections?status=verified")).set(as("nkechi")).expect(200)).body.data.items.find((item: { member: { name: string } }) => item.member.name === "Kemi Ade");
    await request(h.http).post(G(`/collections/${kemi.id}/reverse`)).set(as("bola")).send({}).expect(400);
    const undone = await request(h.http).post(G(`/collections/${kemi.id}/reverse`)).set(as("bola")).send({ reason: "Counted twice" }).expect(201);
    expect(undone.body.data).toMatchObject({ state: "reversed", collection: { status: "reversed", reversal: { reason: "Counted twice" } } });
    const after = await numbers();
    expect(BigInt(after.available.totalMinor)).toBe(BigInt(before.available.totalMinor) - 300000n);
    expect(BigInt(after.outstandingMinor)).toBe(BigInt(before.outstandingMinor) + 300000n);
    expect((await owed("Kemi")).verifiedMinor).toBe("0");
    // Undoing again changes nothing.
    expect((await request(h.http).post(G(`/collections/${kemi.id}/reverse`)).set(as("bola")).send({ reason: "again" }).expect(201)).body.data.state).toBe("reversed");
  });

  it("needs a second person to undo when the rules ask for two approvers", async () => {
    await join("chidi", "chairman");
    const rules = (await request(h.http).get(G()).set(as("nkechi")).expect(200)).body.data.rules.rules;
    await request(h.http).post(G("/rules")).set(as("nkechi")).send({ effectiveFrom: lagosDay(), rules: { ...rules, approvals: { payouts: 1, withdrawals: 1, corrections: 2 } } }).expect(201);
    const target = (await request(h.http).get(G("/collections?status=verified")).set(as("nkechi")).expect(200)).body.data.items[0];
    const asked = await request(h.http).post(G(`/collections/${target.id}/reverse`)).set(as("bola")).send({ reason: "Wrong member" }).expect(201);
    expect(asked.body.data).toMatchObject({ state: "requested", collection: { status: "verified", reversal: { requestedBy: "bola", reason: "Wrong member" } } });
    await request(h.http).post(G(`/collections/${target.id}/reverse`)).set(as("bola")).send({}).expect(403);
    const done = await request(h.http).post(G(`/collections/${target.id}/reverse`)).set(as("chidi")).send({}).expect(201);
    expect(done.body.data).toMatchObject({ state: "reversed", collection: { status: "reversed", reversal: { requestedBy: "bola" } } });
  });

  it("shows collections to every officer, and keeps them in their own group", async () => {
    await request(h.http).get(G("/collections")).set(as("sade")).expect(200);
    await request(h.http).post(G(`/collections/${randomUUID()}/verify`)).set(as("tunde")).send({}).expect(403);
    await request(h.http).post(G(`/collections/${randomUUID()}/verify`)).set(as("bola")).send({}).expect(404);
    await expect(h.client.query("DELETE FROM coop_collections WHERE space_id = $1", [group])).rejects.toThrow(/cannot be deleted/);
    await expect(h.client.query("UPDATE coop_collections SET amount_minor = 1 WHERE space_id = $1", [group])).rejects.toThrow(/cannot be changed/);
  });
});
