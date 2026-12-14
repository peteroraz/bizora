import "reflect-metadata";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeGoogle } from "./test-admin-oidc.js";
import { auth, boot, shop, testEnv, type Harness, type Shop } from "./test-support.js";

const ADMIN = "http://admin.bizora.test";

describe("ADR-096: questions asked of Zora", () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof fakeGoogle>>;
  let ada: Shop;
  let bayo: Shop;
  let boss = "";
  let money = "";
  const as = (cookie: string) => ({ cookie, "x-bizora-admin": "1" });

  beforeAll(async () => {
    google = await fakeGoogle();
    h = await boot(
      testEnv({ GOOGLE_OAUTH_CLIENT_ID: "google-test-client", GOOGLE_OAUTH_CLIENT_SECRET: "google-test-secret", GOOGLE_OAUTH_ISSUER: google.issuer, ADMIN_WEB_ORIGIN: ADMIN, ADMIN_BOOTSTRAP_EMAILS: "boss@bizora.test" }),
    );
    ada = await shop(h.http, "owner@ada.test", "Ada Fabrics");
    bayo = await shop(h.http, "owner@bayo.test", "Bayo Electronics");
    boss = await google.signIn(h.http, "boss@bizora.test", "g-boss");
    await request(h.http).post("/api/admin/v1/staff").set(as(boss)).send({ email: "money@bizora.test", name: "money", roles: ["finance"] }).expect(201);
    money = await google.signIn(h.http, "money@bizora.test", "g-money");
  }, 90_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  it("keeps each question with the answer's article and how sure it was, and only the asker marks it", async () => {
    const asked = await request(h.http)
      .post("/api/v1/zora/questions")
      .set(auth(ada.token))
      .send({ question: "how do I record rent", articleId: "money-expenses", confidence: "sure", page: "/app/money" })
      .expect(201);
    const id = asked.body.data.id as string;
    const row = (await h.client.query<{ tenant_id: string; role: string; question: string; article_id: string; confidence: string; page: string; helpful: boolean | null }>("SELECT * FROM zora_questions WHERE id = $1", [id])).rows[0];
    expect(row).toMatchObject({ tenant_id: ada.tenantId, role: "OWNER", question: "how do I record rent", article_id: "money-expenses", confidence: "sure", page: "/app/money", helpful: null });

    await request(h.http).post(`/api/v1/zora/questions/${id}/feedback`).set(auth(ada.token)).send({ helpful: false }).expect(200);
    // Another business cannot mark it, or even find it.
    await request(h.http).post(`/api/v1/zora/questions/${id}/feedback`).set(auth(bayo.token)).send({ helpful: true }).expect(404);
    expect((await h.client.query("SELECT helpful FROM zora_questions WHERE id = $1", [id])).rows[0]).toEqual({ helpful: false });
  });

  it("refuses what is not a question, an unknown answer or a page outside the app", async () => {
    for (const body of [{ question: "x", articleId: null, confidence: "none" }, { question: "how", articleId: "Not An Id", confidence: "sure" }, { question: "how do i", articleId: null, confidence: "certain" }, { question: "how do i", articleId: null, confidence: "none", page: "https://evil.test" }]) {
      await request(h.http).post("/api/v1/zora/questions").set(auth(ada.token)).send(body).expect(400);
    }
    await request(h.http).post("/api/v1/zora/questions").send({ question: "how do i sell", articleId: null, confidence: "none" }).expect(401);
  });

  it("deletes questions older than 180 days", async () => {
    await h.client.query("INSERT INTO zora_questions (id, tenant_id, user_id, question, confidence, created_at) VALUES (gen_random_uuid(), $1, $2, 'old question', 'none', now() - interval '200 days')", [ada.tenantId, ada.userId]);
    await request(h.http).post("/api/v1/zora/questions").set(auth(ada.token)).send({ question: "where is the bell", articleId: "getting-started-notifications-and-alerts", confidence: "likely" }).expect(201);
    expect((await h.client.query("SELECT count(*)::int AS n FROM zora_questions WHERE question = 'old question'")).rows[0]).toEqual({ n: 0 });
  });

  it("shows Bukzora staff who read cases what Zora could not answer, and which answers did not help", async () => {
    await request(h.http).post("/api/v1/zora/questions").set(auth(bayo.token)).send({ question: "what is the dollar rate today", articleId: null, confidence: "none" }).expect(201);
    const report = await request(h.http).get("/api/admin/v1/zora?days=30").set(as(boss)).expect(200);
    expect(report.body.data.totals).toMatchObject({ asked: 3, sure: 1, likely: 1, unsure: 1, didNotHelp: 1, businesses: 2 });
    expect(report.body.data.articles).toEqual(expect.arrayContaining([{ articleId: "money-expenses", asked: 1, didNotHelp: 1 }]));
    expect(report.body.data.missed.map((row: { question: string; business: string }) => [row.question, row.business])).toEqual([
      ["what is the dollar rate today", "Bayo Electronics"],
      ["how do I record rent", "Ada Fabrics"],
    ]);
    // Finance staff do not read support cases.
    await request(h.http).get("/api/admin/v1/zora").set(as(money)).expect(403);
  });
});
