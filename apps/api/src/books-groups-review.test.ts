import { randomUUID } from "node:crypto";
import request from "supertest";
import { accountNotificationHref } from "@bizora/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, type Harness } from "./test-support.js";

const lagosDay = (offsetDays = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() + offsetDays * 86_400_000));
const rules = { contributionMinor: "500000", frequency: "weekly", startOn: lagosDay(), payoutOrder: "fixed" };

/** Fixes from the review of My Books and groups (ADR-133). */
describe("My Books and groups review fixes (ADR-133)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  let book = "";
  let group = "";
  const G = (rest = "") => `/api/v1/groups/${group}${rest}`;

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola", "tunde", "sade"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@review.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot'), ($1, 'cooperatives', true, 'pilot')", [people.ada!.id]);
    book = (await request(h.http).post("/api/v1/books").set(as("ada")).send({ name: "Shop money", type: "other", currency: "NGN" }).expect(201)).body.data.book.id;
    group = (await request(h.http).post("/api/v1/groups").set(as("ada")).send({ name: "Line 4 ajo", label: "ajo", currency: "NGN", rules }).expect(201)).body.data.group.id;
  });

  afterAll(async () => {
    await h.close();
  });

  it("refuses records before 2000 and a due date before the day of the lending", async () => {
    const add = (body: object) => request(h.http).post(`/api/v1/books/${book}/entries`).set(as("ada")).send({ id: randomUUID(), kind: "lend", amountMinor: "100000", occurredAt: new Date().toISOString(), personName: "Chidi", ...body });
    expect((await add({ occurredAt: "1900-01-01T00:00:00Z" }).expect(400)).body.error.fieldErrors[0].field).toBe("occurredAt");
    expect((await add({ dueOn: "2026-01-01" }).expect(400)).body.error.fieldErrors[0].field).toBe("dueOn");
    await add({ dueOn: lagosDay(30) }).expect(201);
    await add({ occurredAt: "2001-05-01T09:00:00Z" }).expect(201);
  });

  it("keeps an invite link open when someone already in the book or group opens it", async () => {
    const invite = (await request(h.http).post(`/api/v1/spaces/${book}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201)).body.data.invite;
    const mine = await request(h.http).post("/api/v1/space-invites/accept").set(as("ada")).send({ token: invite.token }).expect(201);
    expect(mine.body.data).toMatchObject({ already: true, role: "owner" });
    // Still there for the person it was for.
    const theirs = await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.token }).expect(201);
    expect(theirs.body.data).toMatchObject({ already: false, role: "viewer" });
  });

  it("lets someone leave a shared book or a group, tells the owner, and keeps the last owner", async () => {
    await request(h.http).post(`/api/v1/spaces/${book}/leave`).set(as("bola")).expect(201);
    await request(h.http).get(`/api/v1/books/${book}`).set(as("bola")).expect(404);
    expect((await request(h.http).post(`/api/v1/spaces/${book}/leave`).set(as("ada")).expect(409)).body.error.code).toBe("LAST_OWNER");

    const invite = (await request(h.http).post(G("/officers/invites")).set(as("ada")).send({ role: "treasurer" }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as("tunde")).send({ token: invite.token }).expect(201);
    const joined = (await request(h.http).get("/api/v1/me/notifications").set(as("ada")).expect(200)).body.data.items.find((item: { kind: string }) => item.kind === "space.joined");
    // A group's notice opens the group's officers, not a book page.
    expect(accountNotificationHref(joined)).toBe(`/me/groups/${group}/officers`);
    expect((await request(h.http).get(G("/officers")).set(as("ada")).expect(200)).body.data.ready).toBe(true);

    await request(h.http).post(`/api/v1/spaces/${group}/leave`).set(as("tunde")).expect(201);
    expect((await request(h.http).get(G("/officers")).set(as("ada")).expect(200)).body.data.ready).toBe(false);
    const left = (await request(h.http).get("/api/v1/me/notifications").set(as("ada")).expect(200)).body.data.items.find((item: { kind: string }) => item.kind === "space.left");
    expect(left).toMatchObject({ actorName: "tunde" });
    expect(accountNotificationHref(left)).toBe(`/me/groups/${group}/officers`);
  });

  it("doesn't add a pasted member twice: not when the list is pasted again, nor when a line repeats", async () => {
    const list = "1. Ada Obi 0803 123 4567\n2. Musa Bello 0805 222 3344\n3. Ijeoma Okeke\n4. musa  bello 0805 222 3344";
    const first = await request(h.http).post(G("/members/import")).set(as("ada")).send({ text: list }).expect(201);
    expect(first.body.data.added).toHaveLength(3);
    expect(first.body.data.problems).toEqual([expect.objectContaining({ line: 4, problem: "duplicate" })]);
    const again = await request(h.http).post(G("/members/import")).set(as("ada")).send({ text: `${list}\n5. Kemi Ade 0803 999 0000` }).expect(201);
    expect(again.body.data.added.map((member: { name: string }) => member.name)).toEqual(["Kemi Ade"]);
    expect(again.body.data.problems.map((problem: { line: number; problem: string }) => [problem.line, problem.problem])).toEqual([
      [1, "already_in"],
      [2, "already_in"],
      [3, "already_in"],
      [4, "duplicate"],
    ]);
    const { counts } = (await request(h.http).get(G("/members")).set(as("ada")).expect(200)).body.data;
    expect(counts.active).toBe(4);
  });

  it("gives each place in the payout order to one member, and frees it when they leave", async () => {
    const [ada, musa] = (await request(h.http).get(G("/members")).set(as("ada")).expect(200)).body.data.items;
    await request(h.http).patch(G(`/members/${ada.id}`)).set(as("ada")).send({ payoutPosition: 1 }).expect(200);
    const clash = await request(h.http).patch(G(`/members/${musa.id}`)).set(as("ada")).send({ payoutPosition: 1 }).expect(400);
    expect(clash.body.error.message).toContain("No. 1 Ada Obi already has place 1");
    await request(h.http).post(G("/members")).set(as("ada")).send({ name: "New One", payoutPosition: 1 }).expect(400);
    const left = await request(h.http).patch(G(`/members/${ada.id}`)).set(as("ada")).send({ status: "left" }).expect(200);
    expect(left.body.data.member.payoutPosition).toBeNull();
    await request(h.http).patch(G(`/members/${musa.id}`)).set(as("ada")).send({ payoutPosition: 1 }).expect(200);
  });

  it("refuses joining and leaving days in the future or before 2000", async () => {
    expect((await request(h.http).post(G("/members")).set(as("ada")).send({ name: "Future", joinedOn: lagosDay(3) }).expect(400)).body.error.fieldErrors[0].field).toBe("joinedOn");
    await request(h.http).post(G("/members")).set(as("ada")).send({ name: "Old", joinedOn: "1900-01-01" }).expect(400);
    const [, musa] = (await request(h.http).get(G("/members")).set(as("ada")).expect(200)).body.data.items;
    await request(h.http).patch(G(`/members/${musa.id}`)).set(as("ada")).send({ status: "left", leftOn: lagosDay(2) }).expect(400);
  });

  it("leaves what a member pays and their payout place to the owner; the secretary keeps the register", async () => {
    const invite = (await request(h.http).post(G("/officers/invites")).set(as("ada")).send({ role: "secretary" }).expect(201)).body.data;
    await request(h.http).post("/api/v1/space-invites/accept").set(as("sade")).send({ token: invite.token }).expect(201);
    const [, musa] = (await request(h.http).get(G("/members")).set(as("sade")).expect(200)).body.data.items;
    await request(h.http).patch(G(`/members/${musa.id}`)).set(as("sade")).send({ contributionMinor: "100" }).expect(403);
    await request(h.http).patch(G(`/members/${musa.id}`)).set(as("sade")).send({ payoutPosition: 9 }).expect(403);
    await request(h.http).post(G("/members")).set(as("sade")).send({ name: "Cheap", contributionMinor: "100" }).expect(403);
    await request(h.http).patch(G(`/members/${musa.id}`)).set(as("sade")).send({ phone: "0805 222 3345", status: "on_hold" }).expect(200);
    await request(h.http).post(G("/members")).set(as("sade")).send({ name: "Bisi Ola" }).expect(201);
  });
});
