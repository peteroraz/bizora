import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth, boot, password, shop, type Harness } from "./test-support.js";

/** ADR-113: My Books, part 1: books, their categories and their people. */
describe("My Books: books, categories and people (ADR-113)", () => {
  let h: Harness;
  const people: Record<string, { id: string; token: string }> = {};
  let household = "";

  const as = (who: string) => auth(people[who]!.token);
  const switchOn = (who: string) => h.client.query("INSERT INTO user_features (user_id, feature, enabled, reason) VALUES ($1, 'my_books', true, 'pilot')", [people[who]!.id]);
  const make = (who: string, body: object) => request(h.http).post("/api/v1/books").set(as(who)).send(body);

  beforeAll(async () => {
    h = await boot();
    for (const name of ["ada", "bola", "chidi"]) {
      const response = await request(h.http).post("/api/v1/auth/register").send({ email: `${name}@books.test`, password, displayName: name, intent: "my_books" }).expect(201);
      people[name] = { id: response.body.data.user.id, token: response.body.data.accessToken };
    }
  });

  afterAll(async () => {
    await h.close();
  });

  it("only lets people who are switched on make a book", async () => {
    expect((await make("ada", { name: "Household", type: "household_budget", currency: "NGN" }).expect(403)).body.error.code).toBe("FEATURE_OFF");
    await switchOn("ada");
    const made = await make("ada", { name: "  Household  ", type: "household_budget", currency: "NGN", description: "Food, rent and bills" }).expect(201);
    household = made.body.data.book.id;
    expect(made.body.data.book).toMatchObject({ name: "Household", kind: "book", type: "household_budget", totalMeaning: "recorded", currency: "NGN", role: "owner" });
  });

  it("starts a book with the categories for its type, and says what its total means", async () => {
    const book = (await request(h.http).get(`/api/v1/books/${household}`).set(as("ada")).expect(200)).body.data;
    expect(book.book).toMatchObject({ name: "Household", type: "household_budget", totalMeaning: "recorded", description: "Food, rent and bills", role: "owner" });
    expect(book.categories.map((category: { name: string }) => category.name)).toEqual(["Food and market", "Rent", "Electricity", "Water", "Gas and fuel", "School", "Health", "Income", "Other"]);
    const loans = await make("ada", { name: "Money I lent", type: "personal_loans", currency: "NGN" }).expect(201);
    expect(loans.body.data.book.totalMeaning).toBe("owed");
    const collected = await make("ada", { name: "Church harvest money", type: "money_collected", currency: "NGN" }).expect(201);
    expect(collected.body.data.book.totalMeaning).toBe("holding");
    await make("ada", { name: "Bad", type: "lottery", currency: "NGN" }).expect(400);
    await make("ada", { name: "Bad", type: "other", currency: "BTC" }).expect(400);
  });

  it("adds, renames and hides categories, and adds people", async () => {
    const added = await request(h.http).post(`/api/v1/books/${household}/categories`).set(as("ada")).send({ name: "Generator fuel", direction: "out" }).expect(201);
    await request(h.http).post(`/api/v1/books/${household}/categories`).set(as("ada")).send({ name: "rent" }).expect(409);
    const id = added.body.data.category.id;
    await request(h.http).patch(`/api/v1/books/${household}/categories/${id}`).set(as("ada")).send({ name: "Diesel", archived: true }).expect(200);
    const person = await request(h.http).post(`/api/v1/books/${household}/people`).set(as("ada")).send({ name: "Emeka Hardware", phone: "0803 111 2222" }).expect(201);
    expect(person.body.data).toMatchObject({ person: { name: "Emeka Hardware", phone: "08031112222" }, sameName: false });
    expect((await request(h.http).post(`/api/v1/books/${household}/people`).set(as("ada")).send({ name: "emeka hardware" }).expect(201)).body.data.sameName).toBe(true);
    await request(h.http).post(`/api/v1/books/${household}/people`).set(as("ada")).send({ name: "Short", phone: "12" }).expect(400);
    await request(h.http).patch(`/api/v1/books/${household}/people/${person.body.data.person.id}`).set(as("ada")).send({ note: "Sells cement" }).expect(200);
    const book = (await request(h.http).get(`/api/v1/books/${household}`).set(as("ada")).expect(200)).body.data;
    expect(book.categories.find((category: { id: string }) => category.id === id)).toMatchObject({ name: "Diesel", archived: true });
    expect(book.people.map((entry: { name: string }) => entry.name)).toEqual(["Emeka Hardware", "emeka hardware"]);
  });

  it("lets a viewer read but not change, and keeps others out", async () => {
    const invite = await request(h.http).post(`/api/v1/spaces/${household}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201);
    await request(h.http).post("/api/v1/space-invites/accept").set(as("bola")).send({ token: invite.body.data.invite.token }).expect(201);
    expect((await request(h.http).get(`/api/v1/books/${household}`).set(as("bola")).expect(200)).body.data.book.role).toBe("viewer");
    await request(h.http).patch(`/api/v1/books/${household}`).set(as("bola")).send({ name: "Mine now" }).expect(403);
    await request(h.http).post(`/api/v1/books/${household}/people`).set(as("bola")).send({ name: "Someone" }).expect(403);
    await request(h.http).get(`/api/v1/books/${household}`).set(as("chidi")).expect(404);
    // A business owner who is not in the book sees nothing either.
    const owner = await shop(h.http, "owner@books.test", "Books Shop");
    await request(h.http).get(`/api/v1/books/${household}`).set(auth(owner.token)).expect(404);
    expect((await request(h.http).get("/api/v1/books").set(as("bola")).expect(200)).body.data.items.map((item: { name: string; role: string }) => `${item.name}:${item.role}`)).toEqual(["Household:viewer"]);
  });

  it("renames, archives and restores within the plan's books, and deletes only an empty book", async () => {
    await request(h.http).patch(`/api/v1/books/${household}`).set(as("ada")).send({ name: "Home budget", description: null }).expect(200);
    expect((await request(h.http).get("/api/v1/books").set(as("ada")).expect(200)).body.data.items.map((item: { name: string }) => item.name)).toEqual([
      "Church harvest money",
      "Money I lent",
      "Home budget",
    ]);
    await h.client.query(`UPDATE space_plans SET limits = jsonb_set(limits, '{books}', '3') WHERE code = 'books_free'`);
    expect((await make("ada", { name: "Travel", type: "travel", currency: "NGN" }).expect(402)).body.error.code).toBe("PLAN_LIMIT");
    await request(h.http).post(`/api/v1/books/${household}/archive`).set(as("ada")).expect(200);
    const travel = (await make("ada", { name: "Travel", type: "travel", currency: "NGN" }).expect(201)).body.data.book.id;
    expect((await request(h.http).get("/api/v1/books?archived=1").set(as("ada")).expect(200)).body.data.items.map((item: { name: string }) => item.name)).toEqual(["Home budget"]);
    await request(h.http).post(`/api/v1/books/${household}/restore`).set(as("ada")).expect(402);

    await h.client.query("INSERT INTO evidence_files (id, space_id, sha256, content_type, bytes, object_name, uploaded_by_user_id) VALUES (gen_random_uuid(), $1, repeat('a', 64), 'image/jpeg', 10, 'x', $2)", [household, people.ada!.id]);
    expect((await request(h.http).post(`/api/v1/books/${household}/delete`).set(as("ada")).expect(409)).body.error.code).toBe("BOOK_NOT_EMPTY");
    const invite = (await request(h.http).post(`/api/v1/spaces/${travel}/invites`).set(as("ada")).send({ role: "viewer" }).expect(201)).body.data.invite.token;
    await request(h.http).post(`/api/v1/books/${travel}/delete`).set(as("ada")).expect(200);
    await request(h.http).get(`/api/v1/books/${travel}`).set(as("ada")).expect(404);
    // An invite to a deleted book no longer opens, and doesn't show the book's name.
    const peek = await request(h.http).post("/api/v1/space-invites/peek").send({ token: invite }).expect(410);
    expect(peek.body.error.code).toBe("LINK_REVOKED");
    expect(JSON.stringify(peek.body)).not.toContain("Travel");
    await request(h.http).post("/api/v1/space-invites/accept").set(as("chidi")).send({ token: invite }).expect(410);
  });
});

describe("Where Google sign-in lands a person without a business (ADR-113)", () => {
  it("opens My Books for people who came for it, and business setup for the rest", async () => {
    const { personalHome } = await import("./modules/identity/oauth.service.js");
    expect(personalHome("my_books", "/app")).toBe("/me");
    expect(personalHome("groups", "/setup")).toBe("/me");
    expect(personalHome(null, "/me")).toBe("/me");
    expect(personalHome(null, "/me/books/new")).toBe("/me/books/new");
    expect(personalHome("business", "/setup")).toBeNull();
    expect(personalHome(null, "/mean")).toBeNull();
  });
});
