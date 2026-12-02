import "reflect-metadata";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import { createApp } from "./bootstrap.js";
import { schema } from "./db/schema.js";
import { loadMigrationSql } from "./db/sql.js";
import { createLogger } from "./logging.js";
import { WEB_PROXY_HEADER, clientAddress, sameSecret } from "./common/client-address.js";

const SECRET = "web-proxy-secret-for-tests-at-least-32-chars";
const WEB_SERVER = "34.1.1.1";

describe("clientAddress (ADR-082)", () => {
  const base = { socket: "10.0.0.9", trustProxy: true, hops: 1 };

  it("uses the socket when the proxy is not trusted", () => {
    expect(clientAddress({ ...base, trustProxy: false, forwardedFor: "1.2.3.4", throughWeb: true })).toBe("10.0.0.9");
  });

  it("reads the entry the front end added for direct calls, ignoring anything the caller wrote", () => {
    expect(clientAddress({ ...base, forwardedFor: "6.6.6.6, 1.2.3.4", throughWeb: false })).toBe("1.2.3.4");
  });

  it("reads one further back for calls passed on by the web app", () => {
    expect(clientAddress({ ...base, forwardedFor: `6.6.6.6, 1.2.3.4, ${WEB_SERVER}`, throughWeb: true })).toBe("1.2.3.4");
    expect(clientAddress({ ...base, forwardedFor: `2001:db8::1, ${WEB_SERVER}`, throughWeb: true })).toBe("2001:db8::1");
  });

  it("falls back to the last entry when the chain is short or the entry is not an address", () => {
    expect(clientAddress({ ...base, forwardedFor: WEB_SERVER, throughWeb: true })).toBe(WEB_SERVER);
    expect(clientAddress({ ...base, forwardedFor: `not-an-address, ${WEB_SERVER}`, throughWeb: true })).toBe(WEB_SERVER);
    expect(clientAddress({ ...base, forwardedFor: undefined, throughWeb: false })).toBe("10.0.0.9");
  });

  it("compares secrets in full", () => {
    expect(sameSecret(SECRET, SECRET)).toBe(true);
    expect(sameSecret(SECRET.slice(0, -1), SECRET)).toBe(false);
    expect(sameSecret(undefined, SECRET)).toBe(false);
    expect(sameSecret(SECRET, undefined)).toBe(false);
  });
});

describe("visitor address through the web app (ADR-082)", () => {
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
    THROTTLE_AUTH_LIMIT: 3,
    TRUST_PROXY: true,
    TRUST_PROXY_HOPS: 1,
    WEB_PROXY_SECRET: SECRET,
  };
  let client: PGlite;
  let app: INestApplication;

  beforeAll(async () => {
    client = new PGlite();
    const db = drizzle(client, { schema });
    for (const migration of await loadMigrationSql()) await client.exec(migration.sql);
    app = await createApp(env, db, createLogger("error"));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await client?.close();
  });

  const address = (forwardedFor: string, secret?: string) => {
    const call = request(app.getHttpServer()).get("/api/v1/meta/address").set("x-forwarded-for", forwardedFor);
    return (secret ? call.set(WEB_PROXY_HEADER, secret) : call).expect(200);
  };

  it("shows the visitor's own address only when the web app's secret is right", async () => {
    const chain = `6.6.6.6, 198.51.100.7, ${WEB_SERVER}`;
    expect((await address(chain, SECRET)).body.data).toEqual({ address: "198.51.100.7", throughWeb: true });
    expect((await address(chain)).body.data).toEqual({ address: WEB_SERVER, throughWeb: false });
    expect((await address(chain, "x".repeat(SECRET.length))).body.data).toEqual({ address: WEB_SERVER, throughWeb: false });
  });

  it("is never cached", async () => {
    const response = await address("198.51.100.7");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("counts failed sign-ins per visitor, not per web server", async () => {
    const login = (visitor: string) =>
      request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .set(WEB_PROXY_HEADER, SECRET)
        .set("x-forwarded-for", `${visitor}, ${WEB_SERVER}`)
        .send({ email: "nobody@example.test", password: "Wrong!Passw0rd" });

    for (let attempt = 0; attempt < env.THROTTLE_AUTH_LIMIT; attempt += 1) expect((await login("203.0.113.10")).status).toBe(401);
    expect((await login("203.0.113.10")).status).toBe(429);
    // Another visitor coming through the same web server is not blocked.
    expect((await login("203.0.113.11")).status).toBe(401);
  });

  it("does not let a direct caller pick its own address to dodge the limit", async () => {
    const login = (made: string) =>
      request(app.getHttpServer())
        .post("/api/v1/auth/login")
        .set("x-forwarded-for", `${made}, 192.0.2.99`)
        .send({ email: "nobody@example.test", password: "Wrong!Passw0rd" });

    for (let attempt = 0; attempt < env.THROTTLE_AUTH_LIMIT; attempt += 1) expect((await login(`192.0.2.${attempt}`)).status).toBe(401);
    expect((await login("192.0.2.200")).status).toBe(429);
  });
});
