import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(), payoutOrder: "fixed" };

describe("Cooperatives CO2: members and officers (ADR-132)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let group = "";
  const path = (rest = "") => `/api/v1/groups/${group}${rest}`;

  beforeAll(async () => {
    h = await boot();
    for (const name of ["nkechi", "tunde", "bola", "musa", "stranger"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@members.test`, password, displayName: name, intent: "groups" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'cooperatives', true, 'pilot')", [people.nkechi!.id]);
    const made = await request(h.http).post("/api/v1/groups").set(as("nkechi")).send({ name: "Line 4 ajo", label: "ajo", currency: "NGN", rules }).expect(201);
    group = made.body.data.group.id;
  });

  afterAll(async () => {
    await h.close();
  });

  it("adds members with numbers in order, checks phones, and adds the same member once", async () => {
    const id = randomUUID();
    const first = await request(h.http).post(path("/members")).set(as("nkechi")).send({ id, name: "Mama Ijeoma", phone: "0803 123 4567" }).expect(201);
    expect(first.body.data).toMatchObject({ created: true, member: { id, memberNo: 1, name: "Mama Ijeoma", phone: "+2348031234567", status: "active", joinedOn: lagosDay(), linked: false } });
    // Sent twice from the phone: still one member.
    const again = await request(h.http).post(path("/members")).set(as("nkechi")).send({ id, name: "Mama Ijeoma", phone: "0803 123 4567" }).expect(201);
    expect(again.body.data).toMatchObject({ created: false, member: { memberNo: 1 } });
    const second = await request(h.http).post(path("/members")).set(as("nkechi")).send({ name: "Baba Sule", contributionMinor: "1000000", payoutPosition: 3 }).expect(201);
    expect(second.body.data.member).toMatchObject({ memberNo: 2, phone: null, contributionMinor: "1000000", payoutPosition: 3 });

    expect((await request(h.http).post(path("/members")).set(as("nkechi")).send({ name: "Bad", phone: "0803" }).expect(400)).body.error.fieldErrors[0].field).toBe("phone");
    await request(h.http).post(path("/members")).set(as("nkechi")).send({ name: "" }).expect(400);
    await request(h.http).post(path("/members")).set(as("nkechi")).send({ name: "X", contributionMinor: 500 }).expect(400);
  });

  it("reads a pasted list: shows it first, reports bad phones, and adds the rest", async () => {
    const text = ["1. Chioma Eze 0805 222 3333", "2) 08061112222, Emeka Obi", "- Aunty Funke", "3. Kunle 0803", "4. 0807 999 8888", "", "[12/27/26, 9:15 PM] Halima Musa: +233 24 123 4567"].join("\n");
    const preview = await request(h.http).post(path("/members/import")).set(as("nkechi")).send({ text, dryRun: true }).expect(201);
    expect(preview.body.data.saved).toBe(false);
    expect(preview.body.data.members).toEqual([
      { line: 1, name: "Chioma Eze", phone: "+2348052223333" },
      { line: 2, name: "Emeka Obi", phone: "+2348061112222" },
      { line: 3, name: "Aunty Funke", phone: null },
      { line: 7, name: "Halima Musa", phone: "+233241234567" },
    ]);
    expect(preview.body.data.problems).toEqual([expect.objectContaining({ line: 4, problem: "bad_phone" }), expect.objectContaining({ line: 5, problem: "no_name" })]);
    expect((await request(h.http).get(path("/members")).set(as("nkechi")).expect(200)).body.data.items).toHaveLength(2);

    const saved = await request(h.http).post(path("/members/import")).set(as("nkechi")).send({ text }).expect(201);
    expect(saved.body.data.saved).toBe(true);
    expect(saved.body.data.added.map((member: { memberNo: number }) => member.memberNo)).toEqual([3, 4, 5, 6]);
    expect(saved.body.data.problems).toHaveLength(2);
    const list = await request(h.http).get(path("/members")).set(as("nkechi")).expect(200);
    expect(list.body.data.counts).toEqual({ active: 6, on_hold: 0, left: 0 });
    expect(list.body.data.plan).toMatchObject({ code: "groups_20", members: 20 });
    expect((await request(h.http).get(path("/members?q=emeka")).set(as("nkechi")).expect(200)).body.data.items).toEqual([expect.objectContaining({ name: "Emeka Obi" })]);
    expect((await request(h.http).get(path("/members?q=0805222")).set(as("nkechi")).expect(200)).body.data.items).toEqual([expect.objectContaining({ name: "Chioma Eze" })]);
  });

  it("marks members on hold or left, keeps them, and lets them come back", async () => {
    const list = (await request(h.http).get(path("/members")).set(as("nkechi")).expect(200)).body.data.items;
    const sule = list.find((member: { name: string }) => member.name === "Baba Sule");
    const left = await request(h.http).patch(path(`/members/${sule.id}`)).set(as("nkechi")).send({ status: "left" }).expect(200);
    expect(left.body.data.member).toMatchObject({ status: "left", leftOn: lagosDay() });
    expect((await request(h.http).get(path("/members?status=left")).set(as("nkechi")).expect(200)).body.data.items).toEqual([expect.objectContaining({ name: "Baba Sule" })]);
    const back = await request(h.http).patch(path(`/members/${sule.id}`)).set(as("nkechi")).send({ status: "on_hold", contributionMinor: null }).expect(200);
    expect(back.body.data.member).toMatchObject({ status: "on_hold", leftOn: null, contributionMinor: null });
    await request(h.http).patch(path(`/members/${sule.id}`)).set(as("nkechi")).send({ status: "left", leftOn: "2000-01-01" }).expect(400);
  });

  it("keeps next of kin only when the group turns it on, for the owner and treasurer only", async () => {
    const [ijeoma] = (await request(h.http).get(path("/members?q=Ijeoma")).set(as("nkechi")).expect(200)).body.data.items;
    const kin = { name: "Obinna Okeke", phone: "0809 000 1111", relationship: "Son" };
    expect((await request(h.http).patch(path(`/members/${ijeoma.id}`)).set(as("nkechi")).send({ nextOfKin: kin }).expect(400)).body.error.fieldErrors[0].field).toBe("nextOfKin");

    await h.client.query("INSERT INTO space_members (id, space_id, user_id, role) VALUES (gen_random_uuid(), $1, $2, 'secretary'), (gen_random_uuid(), $1, $3, 'collector')", [group, people.tunde!.id, people.musa!.id]);
    await request(h.http).patch(path()).set(as("tunde")).send({ keepPrivateDetails: true }).expect(403);
    await request(h.http).patch(path()).set(as("nkechi")).send({ keepPrivateDetails: true }).expect(200);
    await request(h.http).patch(path(`/members/${ijeoma.id}`)).set(as("nkechi")).send({ nextOfKin: kin }).expect(200);
    const seen = await request(h.http).get(path(`/members/${ijeoma.id}`)).set(as("nkechi")).expect(200);
    expect(seen.body.data).toMatchObject({ keepsPrivateDetails: true, canSeePrivate: true, member: { nextOfKin: { name: "Obinna Okeke", relationship: "Son" } } });

    // The secretary keeps the register but never sees or changes next of kin; the collector only reads.
    const secretary = await request(h.http).get(path(`/members/${ijeoma.id}`)).set(as("tunde")).expect(200);
    expect(secretary.body.data.canSeePrivate).toBe(false);
    expect(secretary.body.data.member.nextOfKin).toBeUndefined();
    await request(h.http).patch(path(`/members/${ijeoma.id}`)).set(as("tunde")).send({ nextOfKin: kin }).expect(403);
    await request(h.http).patch(path(`/members/${ijeoma.id}`)).set(as("tunde")).send({ name: "Mama Ijeoma Okeke" }).expect(200);
    await request(h.http).get(path("/members")).set(as("musa")).expect(200);
    await request(h.http).post(path("/members")).set(as("musa")).send({ name: "Not allowed" }).expect(403);
    await request(h.http).get(path("/members")).set(as("stranger")).expect(404);
  });

  it("needs a second officer who checks money, invited by the owner, and limits collectors by the plan", async () => {
    const before = await request(h.http).get(path()).set(as("nkechi")).expect(200);
    expect(before.body.data.group).toMatchObject({ officersReady: false, members: { active: 5, on_hold: 1, left: 0 }, keepPrivateDetails: true });
    expect((await request(h.http).get(path("/officers")).set(as("nkechi")).expect(200)).body.data.ready).toBe(false);

    await request(h.http).post(path("/officers/invites")).set(as("tunde")).send({ role: "treasurer" }).expect(403);
    const invite = await request(h.http).post(path("/officers/invites")).set(as("nkechi")).send({ role: "treasurer" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.body.data.token }).expect(201);
    const officers = await request(h.http).get(path("/officers")).set(as("nkechi")).expect(200);
    expect(officers.body.data.ready).toBe(true);
    expect(officers.body.data.members.map((member: { role: string }) => member.role).sort()).toEqual(["collector", "owner", "secretary", "treasurer"]);
    // The treasurer sees next of kin.
    const [ijeoma] = (await request(h.http).get(path("/members?q=Ijeoma")).set(as("bola")).expect(200)).body.data.items;
    expect((await request(h.http).get(path(`/members/${ijeoma.id}`)).set(as("bola")).expect(200)).body.data.member.nextOfKin).toMatchObject({ name: "Obinna Okeke" });

    // Up to 20 members: 2 collectors. Musa is one; one more invite fills it.
    await request(h.http).post(path("/officers/invites")).set(as("nkechi")).send({ role: "collector" }).expect(201);
    expect((await request(h.http).post(path("/officers/invites")).set(as("nkechi")).send({ role: "collector" }).expect(402)).body.error.code).toBe("PLAN_LIMIT");
    // The general space routes can't go round the limit: not by invite, and not by changing a role.
    await request(h.http).post(`/api/v1/spaces/${group}/invites`).set(as("nkechi")).send({ role: "collector" }).expect(400);
    const tunde = officers.body.data.members.find((member: { role: string }) => member.role === "secretary");
    await request(h.http).patch(`/api/v1/spaces/${group}/members/${tunde.id}`).set(as("nkechi")).send({ role: "collector" }).expect(400);
    expect((await request(h.http).patch(path(`/officers/${tunde.id}`)).set(as("nkechi")).send({ role: "collector" }).expect(402)).body.error.code).toBe("PLAN_LIMIT");
    await request(h.http).patch(path(`/officers/${tunde.id}`)).set(as("tunde")).send({ role: "chairman" }).expect(403);
    await request(h.http).patch(path(`/officers/${tunde.id}`)).set(as("nkechi")).send({ role: "chairman" }).expect(200);
  });

  it("moves up a plan band as the group grows, and stops past the largest", async () => {
    const names = (from: number, count: number) => Array.from({ length: count }, (_, index) => `Member ${from + index}`).join("\n");
    await request(h.http).post(path("/members/import")).set(as("nkechi")).send({ text: names(1, 20) }).expect(201);
    expect((await request(h.http).get(path("/members")).set(as("nkechi")).expect(200)).body.data.plan).toMatchObject({ code: "groups_50" });
    const largest = (await h.client.query("SELECT max((limits->>'members')::int) AS n FROM space_plans WHERE product = 'cooperatives' AND NOT retired")).rows[0].n as number;
    const staying = (await h.client.query("SELECT count(*)::int AS n FROM coop_members WHERE space_id = $1 AND status <> 'left'", [group])).rows[0].n as number;
    const refused = await request(h.http).post(path("/members/import")).set(as("nkechi")).send({ text: names(100, largest - staying + 1) }).expect(402);
    expect(refused.body.error.code).toBe("PLAN_LIMIT");
    expect((await h.client.query("SELECT count(*)::int AS n FROM coop_members WHERE space_id = $1 AND status <> 'left'", [group])).rows[0].n).toBe(staying);
  });
});
