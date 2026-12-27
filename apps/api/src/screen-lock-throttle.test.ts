import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, testEnv, type Harness } from "./test-support.js";

describe("the screen lock and the sign-in rate limit (ADR-125)", () => {
  let h: Harness;
  let token = "";

  beforeAll(async () => {
    // A small limit, so it is reached in a few requests.
    h = await boot(testEnv({ THROTTLE_AUTH_LIMIT: 3 }));
    const registered = await request(h.http).post("/api/v1/auth/register").send({ email: "ada@throttle.test", password, displayName: "Ada", intent: "my_books" }).expect(201);
    token = registered.body.data.accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it("reads the lock and opens it however often, from one address, while signing in stays limited", async () => {
    // Phones on one shop connection read the status on every page load: never refused for that.
    for (let read = 0; read < 10; read += 1) await request(h.http).get("/api/v1/auth/screen-lock").set(auth(token)).expect(200);
    await request(h.http).post("/api/v1/auth/screen-lock/lock").set(auth(token)).send({}).expect(200);
    const wrong = await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(token)).send({ way: "password", password: "not-the-password" });
    expect(wrong.status).toBe(400);
    await request(h.http).post("/api/v1/auth/screen-lock/unlock").set(auth(token)).send({ way: "password", password }).expect(200);

    // Guessing passwords to sign in is still limited per address.
    const tries = [];
    for (let attempt = 0; attempt < 4; attempt += 1) tries.push((await request(h.http).post("/api/v1/auth/login").send({ email: "ada@throttle.test", password: "wrong-password" })).status);
    expect(tries).toContain(429);
  });
});
