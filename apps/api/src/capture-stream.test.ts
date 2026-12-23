import "reflect-metadata";
import { PGlite } from "@electric-sql/pglite";
import type { AppEnv } from "@bizora/config/env";
import type { INestApplication } from "@nestjs/common";
import { drizzle } from "drizzle-orm/pglite";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { AiCreditsService } from "./modules/credits/ai-credits.service.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./bootstrap.js";
import { schema } from "./db/schema.js";
import { loadMigrationSql } from "./db/sql.js";
import { createLogger } from "./logging.js";

const env: AppEnv = {
  NODE_ENV: "test",
  API_PORT: 3001,
  LOG_LEVEL: "error",
  DATABASE_URL: "postgres://bizora:bizora@localhost:5432/bizora_test",
  JWT_SECRET: "test-secret-must-be-at-least-32-chars",
  JWT_ACCESS_TTL: "1h",
  JWT_REFRESH_TTL: "7d",
  WEB_ORIGIN: "http://localhost:3000",
  COOKIE_SECURE: false,
  COOKIE_SAMESITE: "lax",
  THROTTLE_TTL_MS: 60_000,
  THROTTLE_AUTH_LIMIT: 100,
  INVITE_TOKEN_EXPOSE: true,
  TRUST_PROXY: false,
  // Several staff are invited; plan limits are tested in staff-devices.test.ts.
  DEFAULT_PLAN_CODE: "business",
  AI_PROVIDER: "fake",
  };

const password = "LocalOnly!Passw0rd";

type Http = Parameters<typeof request>[0];

async function registerOwner(http: Http, label: string, industryCode = "general-retail") {
  const owner = await request(http)
    .post("/api/v1/auth/register")
    .send({
      email: `owner.${label}@capture-stream.test`,
      password,
      displayName: `Owner ${label}`,
      organizationName: `Shop ${label}`,
      countryCode: "NG",
      baseCurrencyCode: "NGN",
      timezone: "Africa/Lagos",
      industryCode,
    })
    .expect(201);
  const token = owner.body.data.accessToken as string;
  await request(http)
    .patch("/api/v1/onboarding")
    .set("authorization", `Bearer ${token}`)
    .send({
      countryCode: "NG",
      industryCode,
      baseCurrencyCode: "NGN",
      timezone: "Africa/Lagos",
      businessName: `Shop ${label}`,
      branchName: "Main",
    })
    .expect(200);
  const me = await request(http).get("/api/v1/auth/me").set("authorization", `Bearer ${token}`).expect(200);
  return {
    token,
    tenantId: me.body.data.tenant.tenantId as string,
    businessId: me.body.data.tenant.businessId as string,
    branchId: me.body.data.tenant.branchId as string,
  };
}

const SOUND = Buffer.from("OggS not really a recording, the fake model does not listen");

/** Lines of a streamed capture answer (ADR-119). */
function lines(text: string) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { type: string; rows?: Record<string, string>[]; data?: { rows: Record<string, string>[]; transcript: string | null; credits: { used: number } }; error?: { code: string } });
}

/** Supertest gathers a streamed answer whole; the lines are what matter here. */
const text = (response: request.Response, callback: (error: Error | null, body: string) => void) => {
  let body = "";
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => (body += chunk));
  response.on("end", () => callback(null, body));
};

describe("Faster voice reads: raw recordings and rows as they are read (ADR-119)", () => {
  let app: INestApplication;
  let client: PGlite;
  let a: Awaited<ReturnType<typeof registerOwner>>;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    client = new PGlite();
    const db = drizzle(client, { schema });
    for (const migration of await loadMigrationSql()) {
      await client.exec(migration.sql);
    }
    app = await createApp(env, db, createLogger("error"));
    await app.init();
    a = await registerOwner(app.getHttpServer(), "a");
  });

  afterAll(async () => {
    await app.close();
    await client.close();
  });

  it("takes a recording as raw bytes and streams each row before the whole answer", async () => {
    const http = app.getHttpServer();
    const answer = await request(http)
      .post("/api/v1/captures/voice?target=stock_count&note=" + encodeURIComponent("Front shelf"))
      .set(auth(a.token))
      .set("content-type", "audio/webm;codecs=opus")
      .set("accept", "application/x-ndjson")
      .buffer(true)
      .parse(text)
      .send(SOUND)
      .expect(200);
    expect(answer.headers["content-type"]).toContain("application/x-ndjson");
    const events = lines(answer.body as string);
    expect(events.at(-1)?.type).toBe("done");
    const streamed = events.filter((event) => event.type === "rows").flatMap((event) => event.rows ?? []);
    const done = events.at(-1)?.data;
    expect(streamed.length).toBeGreaterThan(0);
    // What was shown early is exactly what the whole answer kept, in the same order.
    expect(done?.rows.slice(0, streamed.length)).toEqual(streamed);
    expect(done?.rows[0]).toMatchObject({ counted: "9", note: "Shelf count" });
    // Only a sale at the counter asks for what was said.
    expect(done?.transcript).toBeNull();
    expect(done?.credits.used).toBe(6);

    const audit = await client.query<{ metadata_json: string }>("SELECT metadata_json FROM audit_events WHERE tenant_id = $1 AND action = 'capture.drafted'", [a.tenantId]);
    const metadata = JSON.parse(audit.rows[0]?.metadata_json ?? "{}");
    expect(metadata).toMatchObject({ target: "stock_count", files: ["audio/webm"] });
    // Counted from the base64 size, so within a byte or two.
    expect(Math.abs(metadata.bytes - SOUND.length)).toBeLessThanOrEqual(2);
    expect(metadata.timing).toEqual({ uploadMs: expect.any(Number), firstRowMs: expect.any(Number), modelMs: expect.any(Number), serverMs: expect.any(Number) });
    expect(JSON.stringify(audit.rows[0])).not.toContain("Front shelf");
  });

  it("streams a sale spoken at the counter with what was said, and a JSON body read the old way still works", async () => {
    const http = app.getHttpServer();
    const sale = await request(http).post("/api/v1/captures/voice?target=cart").set(auth(a.token)).set("content-type", "audio/mp4").send(SOUND).expect(200);
    expect(sale.body.data.transcript).toBe("I sold two Peak Milk for cash.");
    const streamed = await request(http)
      .post("/api/v1/captures")
      .set(auth(a.token))
      .set("accept", "application/x-ndjson")
      .buffer(true)
      .parse(text)
      .send({ target: "sales", files: [{ mimeType: "image/jpeg", data: SOUND.toString("base64") }] })
      .expect(200);
    const events = lines(streamed.body as string);
    expect(events.filter((event) => event.type === "rows").length).toBeGreaterThan(0);
    expect(events.at(-1)?.data?.rows).toHaveLength(2);
  });

  it("refuses a recording that is empty, too big, of an unknown type or for nothing, before any read is counted", async () => {
    const http = app.getHttpServer();
    const before = (await request(http).get("/api/v1/captures/status").set(auth(a.token)).expect(200)).body.data.credits.used;
    await request(http).post("/api/v1/captures/voice?target=sales").set(auth(a.token)).set("content-type", "audio/webm").send(Buffer.alloc(0)).expect(400);
    await request(http).post("/api/v1/captures/voice?target=sales").set(auth(a.token)).set("content-type", "audio/webm").send(Buffer.alloc(4 * 1024 * 1024 + 1)).expect(413);
    await request(http).post("/api/v1/captures/voice?target=sales").set(auth(a.token)).set("content-type", "audio/x-flac").send(SOUND).expect(415);
    await request(http).post("/api/v1/captures/voice?target=nothing").set(auth(a.token)).set("content-type", "audio/webm").send(SOUND).expect(400);
    // Refused before the stream begins: an ordinary error answer, not a line.
    const refused = await request(http).post("/api/v1/captures/voice").set(auth(a.token)).set("content-type", "audio/webm").set("accept", "application/x-ndjson").send(SOUND).expect(400);
    expect(refused.body.error.code).toBe("VALIDATION_FAILED");
    expect((await request(http).get("/api/v1/captures/status").set(auth(a.token)).expect(200)).body.data.credits.used).toBe(before);
  });

  it("stops when the month's credits are used up, with an ordinary error, also when streaming (ADR-120)", async () => {
    const http = app.getHttpServer();
    await client.query(`UPDATE organization_plans SET limit_overrides = '{"ai_monthly_credits": 1}' WHERE tenant_id = $1`, [a.tenantId]);
    const limited = await request(http).post("/api/v1/captures/voice?target=sales").set(auth(a.token)).set("content-type", "audio/webm").set("accept", "application/x-ndjson").send(SOUND).expect(402);
    expect(limited.body.error.code).toBe("AI_CREDITS_USED");
  });

  it("never lets reads at the same moment take more than what is left (ADR-120)", async () => {
    const credits = app.get(AiCreditsService);
    const owner = { scope: "business" as const, scopeId: randomUUID(), allowance: 10, timeZone: "Africa/Lagos" };
    // Three credits are held for each read under way: with 10, the fourth may still start, the fifth may not.
    const started = await Promise.allSettled(Array.from({ length: 10 }, () => credits.start(owner)));
    const tickets = started.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    expect(tickets).toHaveLength(4);
    expect(started.filter((result) => result.status === "rejected").every((result) => (result as PromiseRejectedResult).reason.code === "AI_CREDITS_USED")).toBe(true);
    for (const ticket of tickets) await credits.finish(ticket, null);
    const [row] = (await client.query<{ used: string; held: string }>("SELECT used_nanos::text AS used, reserved_nanos::text AS held FROM ai_credits WHERE scope_id = $1", [owner.scopeId])).rows;
    expect(row).toEqual({ used: "0", held: "0" });
  });

  it("is not open to someone signed out", async () => {
    await request(app.getHttpServer()).post("/api/v1/captures/voice?target=sales").set("content-type", "audio/webm").send(SOUND).expect(401);
  });
});
