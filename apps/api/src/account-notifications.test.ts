import { createECDH, randomBytes } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spacePermissionsFor } from "@bizora/contracts";
import { ConfirmationsService } from "./modules/confirmations/confirmations.service.js";
import type { RecordingPushSender } from "./modules/notifications/push.sender.js";
import { SpacesService } from "./modules/spaces/spaces.service.js";
import { PUSH } from "./tokens.js";
import { auth, boot, password, shop, testEnv, type Harness } from "./test-support.js";

const VAPID = Buffer.alloc(32, 7).toString("base64");

function phone() {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`, keys: { p256dh: keys.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
}

/** ADR-112: a person's notifications and phone alerts from their books and groups, with or without a business. */
describe("notifications for books and groups (ADR-112)", () => {
  let h: Harness;
  let sender: RecordingPushSender;
  const people: Record<string, { id: string; token: string }> = {};
  let book: string;
  const adaPhone = phone();

  const inbox = async (who: string) => (await request(h.http).get("/api/v1/me/notifications").set(auth(people[who]!.token)).expect(200)).body.data;

  beforeAll(async () => {
    h = await boot(testEnv({ VAPID_PRIVATE_KEY: VAPID }));
    sender = h.app.get(PUSH) as RecordingPushSender;
    for (const name of ["ada", "bola"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@alerts-me.test`, password, displayName: name === "ada" ? "Ada Okafor" : "Bola Ade", intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
    book = (await h.app.get(SpacesService).create({ userId: people.ada!.id, correlationId: "test" }, { kind: "book", name: "Ada household", currency: "NGN", timeZone: "Africa/Lagos" })).id;
  });

  afterAll(async () => {
    await h.close();
  });

  it("lets a person with no business turn alerts on for their own phone", async () => {
    expect((await request(h.http).get("/api/v1/me/push/key").set(auth(people.ada!.token)).expect(200)).body.data.publicKey).toEqual(expect.any(String));
    await request(h.http).post("/api/v1/me/push/subscriptions").set(auth(people.ada!.token)).send(adaPhone).expect(200);
    await request(h.http).post("/api/v1/me/push/subscriptions").set(auth(people.ada!.token)).send({ ...phone(), endpoint: "https://evil.example/push" }).expect(400);
    expect(await inbox("ada")).toEqual({ unread: 0, items: [] });
  });

  it("tells the owners when someone joins, and alerts their phone without amounts", async () => {
    const invite = await request(h.http).post(`/api/v1/spaces/${book}/invites`).set(auth(people.ada!.token)).send({ role: "editor" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(auth(people.bola!.token)).send({ token: invite.body.data.invite.token }).expect(201);
    const ada = await inbox("ada");
    expect(ada.unread).toBe(1);
    expect(ada.items[0]).toMatchObject({ kind: "space.joined", spaceId: book, spaceName: "Ada household", actorName: "Bola Ade", textKey: "space_joined", href: `/me/spaces/${book}`, read: false, data: { role: "editor" } });
    const alert = sender.delivered.find((sent) => sent.endpoint === adaPhone.endpoint);
    expect(alert?.payload).toMatchObject({ business: "Ada household", key: "space_joined", values: { name: "Bola Ade", number: "", summary: "" }, url: `/me/spaces/${book}` });
    expect((await inbox("bola")).items).toEqual([]);
  });

  it("tells the sender at once how a confirmation link was answered", async () => {
    const space = { userId: people.ada!.id, spaceId: book, kind: "book" as const, name: "Ada household", status: "active" as const, currency: "NGN", timeZone: "Africa/Lagos", memberId: "", role: "owner" as const, permissions: spacePermissionsFor("book", "owner"), correlationId: "test", ip: null, userAgent: null };
    const link = await h.app.get(ConfirmationsService).create(space, { entityType: "book_entry", entityId: book, recipientLabel: "Emeka Hardware", amountMinor: 2500000n, occurredOn: "2026-12-16" });
    const { nonce } = (await request(h.http).post("/api/v1/public/confirmations/peek").send({ token: link.token })).body.data;
    await request(h.http).post("/api/v1/public/confirmations/answer").send({ token: link.token, nonce, answer: "not_received" }).expect(201);
    const ada = await inbox("ada");
    expect(ada.items[0]).toMatchObject({ kind: "confirmation.answered", actorName: "Emeka Hardware", textKey: "confirmation_not_received", data: { answer: "not_received", requestId: link.id } });
    const alerts = sender.delivered.filter((sent) => sent.endpoint === adaPhone.endpoint);
    expect(alerts.at(-1)?.payload).toMatchObject({ key: "confirmation_not_received", values: { name: "Emeka Hardware" } });
    expect(JSON.stringify(alerts.at(-1)?.payload)).not.toContain("25,000");
  });

  it("tells someone they were removed, and marks notifications read", async () => {
    const members = (await request(h.http).get(`/api/v1/spaces/${book}/members`).set(auth(people.ada!.token)).expect(200)).body.data.members as { id: string; displayName: string }[];
    await request(h.http).post(`/api/v1/spaces/${book}/members/${members.find((member) => member.displayName === "Bola Ade")!.id}/remove`).set(auth(people.ada!.token)).expect(201);
    expect((await inbox("bola")).items[0]).toMatchObject({ kind: "space.removed", href: "/me", data: { spaceName: "Ada household" } });

    const first = (await inbox("ada")).items.at(-1).id as string;
    const after = await request(h.http).post("/api/v1/me/notifications/read").set(auth(people.ada!.token)).send({ ids: [first] }).expect(200);
    expect(after.body.data.unread).toBe(1);
    expect((await request(h.http).post("/api/v1/me/notifications/read").set(auth(people.ada!.token)).send({}).expect(200)).body.data.unread).toBe(0);
    // Marking someone else's notification read changes nothing.
    await request(h.http).post("/api/v1/me/notifications/read").set(auth(people.ada!.token)).send({ ids: [(await inbox("bola")).items[0].id] }).expect(200);
    expect((await inbox("bola")).unread).toBe(1);
  });

  it("works for a business owner too, and needs a sign-in", async () => {
    const owner = await shop(h.http, "owner@alerts-me.test", "Alerts Shop");
    expect((await request(h.http).get("/api/v1/me/notifications").set(auth(owner.token)).expect(200)).body.data.items).toEqual([]);
    await request(h.http).get("/api/v1/me/notifications").expect(401);
  });
});
