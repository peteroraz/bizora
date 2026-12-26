import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminMyBooksMeasuresService } from "./modules/admin/admin-my-books-measures.service.js";
import { auth, boot, password, type Harness } from "./test-support.js";

describe("the pilot's week-2 and week-4 question in My Books (ADR-129)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  const as = (who: string) => auth(people[who]!.token);
  const due = async (who: string) => (await request(h.http).get("/api/v1/me/pilot-feedback").set(as(who)).expect(200)).body.data.due;
  const answer = (who: string, body: object) => request(h.http).post("/api/v1/me/pilot-feedback").set(as(who)).send(body);
  /** Moves the person's first book this many days into the past. */
  const bookAge = (who: string, days: number) =>
    h.client.query(`UPDATE spaces SET created_at = now() - interval '${days} days' WHERE id IN (SELECT space_id FROM space_members WHERE user_id = $1)`, [people[who]!.id]);

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola", "chidi"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@feedback.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
      if (name !== "chidi") await h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[name]!.id]);
    }
    for (const name of ["ada", "bola"]) await request(h.http).post("/api/v1/books").set(as(name)).send({ name: `${name} home`, type: "household_budget", currency: "NGN" }).expect(201);
  });

  afterAll(async () => {
    await h.close();
  });

  it("asks after 2 weeks with a book, once, and again after 4 weeks", async () => {
    expect(await due("ada")).toBeNull();
    await answer("ada", { week: 2, answer: "very" }).expect(409);

    await bookAge("ada", 15);
    expect(await due("ada")).toEqual({ week: 2 });
    await answer("ada", { week: 2, answer: "somewhat", comment: "I want reminders\u0000 for money I lent.  " }).expect(200);
    expect(await due("ada")).toBeNull();
    // Answering again keeps the first answer.
    await answer("ada", { week: 2, answer: "not_yet" }).expect(200);
    const { rows } = await h.client.query("SELECT answer, comment FROM pilot_feedback WHERE user_id = $1", [people.ada!.id]);
    expect(rows).toEqual([{ answer: "somewhat", comment: "I want reminders for money I lent." }]);

    await answer("ada", { week: 4, answer: "very" }).expect(409);
    await bookAge("ada", 29);
    expect(await due("ada")).toEqual({ week: 4 });
    await answer("ada", { week: 4, answer: "very" }).expect(200);
    expect(await due("ada")).toBeNull();
  });

  it("counts Not now as an answer, asks only the latest week due, and only people with My Books on", async () => {
    // Back after a month: week 4 only; Not now keeps no comment and isn't asked again.
    await bookAge("bola", 35);
    expect(await due("bola")).toEqual({ week: 4 });
    await answer("bola", { week: 4, answer: "skipped", comment: "ignored" }).expect(200);
    expect(await due("bola")).toBeNull();
    expect((await h.client.query("SELECT comment FROM pilot_feedback WHERE user_id = $1", [people.bola!.id])).rows).toEqual([{ comment: null }]);

    expect(await due("chidi")).toBeNull();
    await answer("ada", { week: 3, answer: "very" }).expect(400);
    await answer("ada", { week: 2, answer: "great" }).expect(400);
    await answer("ada", { week: 2, answer: "very", comment: "x".repeat(501) }).expect(400);
    await request(h.http).get("/api/v1/me/pilot-feedback").expect(401);
  });

  it("shows Bukzora staff the answers and the comments in the pilot measures", async () => {
    const measures = await h.app.get(AdminMyBooksMeasuresService).overview("14");
    expect(measures.feedback.week2).toEqual({ very: 0, somewhat: 1, not_yet: 0, skipped: 0 });
    expect(measures.feedback.week4).toEqual({ very: 1, somewhat: 0, not_yet: 0, skipped: 1 });
    expect(measures.feedback.comments).toEqual([expect.objectContaining({ userId: people.ada!.id, name: "ada", week: 2, answer: "somewhat", comment: "I want reminders for money I lent." })]);
  });
});
