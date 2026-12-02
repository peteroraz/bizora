import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { generateRequestDetails } from "web-push";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPushServiceAddress } from "@bizora/contracts";
import { RecordingPushSender, WebPushSender, vapidKeys, vapidSubject } from "./modules/notifications/push.sender.js";
import { createLogger } from "./logging.js";
import { PUSH } from "./tokens.js";
import { auth, boot, product, shop, staff, testEnv, type Harness, type Shop } from "./test-support.js";

const VAPID = Buffer.alloc(32, 7).toString("base64");

/** What a browser sends when alerts are turned on. */
function phone(host = "fcm.googleapis.com") {
  const keys = createECDH("prime256v1");
  keys.generateKeys();
  return {
    endpoint: `https://${host}/fcm/send/${randomBytes(12).toString("hex")}`,
    keys: { p256dh: keys.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
  };
}

describe("phone alert keys and addresses (ADR-083)", () => {
  it("works out the public key from the 32-byte private key", () => {
    const keys = vapidKeys(VAPID);
    const raw = Buffer.from(keys.publicKey, "base64url");
    expect(raw).toHaveLength(65);
    expect(raw[0]).toBe(4);
    expect(() => vapidKeys(Buffer.alloc(16, 1).toString("base64"))).toThrow();
  });

  it("signs and encrypts real alerts with those keys", () => {
    const keys = vapidKeys(VAPID);
    expect(new WebPushSender(VAPID, "https://bizora.app", createLogger("error")).publicKey).toBe(keys.publicKey);
    const target = phone();
    const details = generateRequestDetails(target, JSON.stringify({ id: "x" }), { vapidDetails: { subject: "https://bizora.app", ...keys }, TTL: 60 });
    const header = String(details.headers.Authorization);
    const [, token = "", key = ""] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
    expect(key).toBe(keys.publicKey);
    // The signature checks out against the public key browsers were given.
    const [head = "", claims = "", signature = ""] = token.split(".");
    const raw = Buffer.from(keys.publicKey, "base64url");
    const jwk = { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") };
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    expect(details.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(Buffer.isBuffer(details.body) && details.body.length > 0).toBe(true);
  });

  it("names the site as the sender only when it is https", () => {
    expect(vapidSubject("https://bizora.app")).toBe("https://bizora.app");
    expect(vapidSubject("http://localhost:3000")).toMatch(/^mailto:/);
  });

  it("accepts only the browsers' own push services", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x"]) {
      expect(isPushServiceAddress(ok)).toBe(true);
    }
    for (const bad of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com:8443/fcm/send/x",
      "https://user:pass@fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://169.254.169.254/computeMetadata/v1/",
      "https://localhost/x",
      "not a url",
    ]) {
      expect(isPushServiceAddress(bad)).toBe(false);
    }
  });
});

describe("phone alerts (ADR-083)", () => {
  let h: Harness;
  let owner: Shop;
  let other: Shop;
  let cashier = "";
  let sender: RecordingPushSender;
  const ownerPhone = phone();
  const cashierPhone = phone("web.push.apple.com");
  const otherPhone = phone();
  let sequence = 0;
  const enquire = () => {
    sequence += 1;
    return request(h.http)
      .post("/api/v1/public/storefronts/alerts-shop/enquiries")
      .send({ name: "Bola Ade", phone: `0803555${String(1000 + sequence).padStart(4, "0")}`, comment: "Is the rice in stock?", consent: true, openedMs: 9000 })
      .expect(201);
  };
  const to = (endpoint: string) => sender.delivered.filter((sent) => sent.endpoint === endpoint);
  const rows = async (endpoint: string) => (await h.client.query<{ n: number }>("SELECT count(*)::int AS n FROM push_subscriptions WHERE endpoint = $1", [endpoint])).rows[0]?.n ?? 0;

  beforeAll(async () => {
    h = await boot(testEnv({ VAPID_PRIVATE_KEY: VAPID }));
    sender = h.app.get(PUSH) as RecordingPushSender;
    owner = await shop(h.http, "owner@alerts.test", "Alerts Shop");
    other = await shop(h.http, "other@alerts.test", "Other Shop");
    cashier = await staff(h.http, owner, "cashier@alerts.test", "CASHIER");
    await request(h.http).patch("/api/v1/organizations/current/profile").set(auth(owner.token)).send({ handle: "alerts-shop" }).expect(200);
    const rice = await product(h.http, owner.token, "Rice 50kg", "7500000");
    await request(h.http).post("/api/v1/online/listings").set(auth(owner.token)).send({ productId: rice }).expect(201);
    await request(h.http).put("/api/v1/online/settings").set(auth(owner.token)).send({ published: true }).expect(200);
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  it("gives browsers the public key, never the private one", async () => {
    const response = await request(h.http).get("/api/v1/push/key").set(auth(owner.token)).expect(200);
    expect(response.body.data.publicKey).toBe(vapidKeys(VAPID).publicKey);
    expect(JSON.stringify(response.body)).not.toContain(VAPID);
    await request(h.http).get("/api/v1/push/key").expect(401);
  });

  it("refuses addresses that are not a browser push service", async () => {
    for (const endpoint of ["https://evil.example/hook", "http://fcm.googleapis.com/fcm/send/x", "https://169.254.169.254/computeMetadata/v1/"]) {
      await request(h.http).post("/api/v1/push/subscriptions").set(auth(owner.token)).send({ ...phone(), endpoint }).expect(400);
    }
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(owner.token)).send({ endpoint: ownerPhone.endpoint, keys: { p256dh: "short", auth: "x" } }).expect(400);
  });

  it("sends a new notification to the phones of the person it is for, once, with no amounts", async () => {
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(owner.token)).send(ownerPhone).expect(200);
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(cashier)).send(cashierPhone).expect(200);
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(other.token)).send(otherPhone).expect(200);

    await enquire();
    const alerts = to(ownerPhone.endpoint);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload).toMatchObject({ business: "Alerts Shop", key: "online_enquiry", url: "/app/enquiries", values: { name: "Bola Ade" } });
    expect(JSON.stringify(alerts[0]?.payload)).not.toContain("7500000");
    // Enquiries are not for cashiers, and another business never hears about this one.
    expect(to(cashierPhone.endpoint)).toHaveLength(0);
    expect(to(otherPhone.endpoint)).toHaveLength(0);

    // The bell asking again sends nothing twice.
    await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    expect(to(ownerPhone.endpoint)).toHaveLength(1);
  });

  it("sends what an earlier request left behind when the bell next asks", async () => {
    const before = to(ownerPhone.endpoint).length;
    await h.client.query(
      "INSERT INTO notifications (id, tenant_id, membership_id, kind, data) SELECT gen_random_uuid(), tenant_id, id, 'business.reinstated', '{}' FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [owner.tenantId, owner.userId],
    );
    await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    expect(to(ownerPhone.endpoint)).toHaveLength(before + 1);
    expect(to(ownerPhone.endpoint).at(-1)?.payload).toMatchObject({ key: "business_reinstated", url: "/app" });
  });

  it("drops alerts more than an hour late, and marks them handled", async () => {
    const before = to(ownerPhone.endpoint).length;
    await h.client.query(
      "INSERT INTO notifications (id, tenant_id, membership_id, kind, data, created_at) SELECT gen_random_uuid(), tenant_id, id, 'business.reinstated', '{}', now() - interval '2 hours' FROM memberships WHERE tenant_id = $1 AND user_id = $2",
      [owner.tenantId, owner.userId],
    );
    await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    expect(to(ownerPhone.endpoint)).toHaveLength(before);
    const waiting = await h.client.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE pushed_at IS NULL");
    expect(waiting.rows[0]?.n).toBe(0);
  });

  it("does not alert people who were suspended", async () => {
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(owner.token)).send(ownerPhone).expect(200);
    const before = to(ownerPhone.endpoint).length;
    await h.client.query("UPDATE memberships SET status = 'SUSPENDED' WHERE tenant_id = $1 AND user_id = $2", [owner.tenantId, owner.userId]);
    await enquire();
    expect(to(ownerPhone.endpoint)).toHaveLength(before);
    await h.client.query("UPDATE memberships SET status = 'ACTIVE' WHERE tenant_id = $1 AND user_id = $2", [owner.tenantId, owner.userId]);
  });

  it("forgets a phone whose browser says it turned alerts off", async () => {
    sender.gone.add(ownerPhone.endpoint);
    await enquire();
    expect(await rows(ownerPhone.endpoint)).toBe(0);
    sender.gone.delete(ownerPhone.endpoint);
  });

  it("moves a phone to whoever signs in on it, and lets only its person turn it off", async () => {
    const shared = phone();
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(owner.token)).send(shared).expect(200);
    await request(h.http).post("/api/v1/push/subscriptions").set(auth(other.token)).send(shared).expect(200);
    const row = await h.client.query<{ tenant_id: string }>("SELECT tenant_id FROM push_subscriptions WHERE endpoint = $1", [shared.endpoint]);
    expect(row.rows).toEqual([{ tenant_id: other.tenantId }]);

    await request(h.http).delete("/api/v1/push/subscriptions").set(auth(owner.token)).send({ endpoint: shared.endpoint }).expect(200);
    expect(await rows(shared.endpoint)).toBe(1);
    await request(h.http).delete("/api/v1/push/subscriptions").set(auth(other.token)).send({ endpoint: shared.endpoint }).expect(200);
    expect(await rows(shared.endpoint)).toBe(0);
  });

  it("keeps at most ten phones per person", async () => {
    for (let count = 0; count < 12; count += 1) {
      await request(h.http).post("/api/v1/push/subscriptions").set(auth(cashier)).send(phone()).expect(200);
    }
    const mine = await h.client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM push_subscriptions s JOIN memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id JOIN users u ON u.id = m.user_id WHERE u.email = 'cashier@alerts.test'",
    );
    expect(mine.rows[0]?.n).toBe(10);
  });
});

describe("phone alerts not set up (ADR-083)", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await boot(testEnv());
  }, 60_000);
  afterAll(async () => {
    await h?.close();
  });

  it("offers no key and keeps no backlog", async () => {
    const owner = await shop(h.http, "owner@no-alerts.test", "No Alerts Shop");
    expect((await request(h.http).get("/api/v1/push/key").set(auth(owner.token)).expect(200)).body.data.publicKey).toBeNull();
    await h.client.query("INSERT INTO notifications (id, tenant_id, membership_id, kind, data) SELECT gen_random_uuid(), tenant_id, id, 'business.reinstated', '{}' FROM memberships WHERE tenant_id = $1", [owner.tenantId]);
    await request(h.http).get("/api/v1/notifications").set(auth(owner.token)).expect(200);
    const waiting = await h.client.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE pushed_at IS NULL");
    expect(waiting.rows[0]?.n).toBe(0);
  });
});
