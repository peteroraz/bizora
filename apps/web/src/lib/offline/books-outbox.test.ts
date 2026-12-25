import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { flush, keep, removeRefused, type SendRecord, waiting } from "./books-outbox";

const ADA = "00000000-0000-4000-8000-00000000000a";
const BOLA = "00000000-0000-4000-8000-00000000000b";
const BOOK = "00000000-0000-4000-8000-0000000000b1";

let counter = 0;
const record = (userId = ADA, amountMinor = "150000") => {
  counter += 1;
  const id = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
  return { id, userId, spaceId: BOOK, bookName: "Home", currency: "NGN", personName: null, payload: { id, kind: "out", amountMinor, occurredAt: "2026-12-18T10:00:00.000Z" } };
};

describe("My Books records kept with no network (ADR-115)", () => {
  beforeEach(async () => {
    for (const userId of [ADA, BOLA]) for (const item of await waiting(userId)) await removeRefused(userId, item.id);
    indexedDB.deleteDatabase("bukzora-books");
  });

  it("keeps a record once, sends this person's records oldest first, and forgets them once the book has them", async () => {
    const first = await keep(record(), 1_000);
    await keep(first, 2_000);
    const second = await keep(record(), 3_000);
    await keep(record(BOLA), 4_000);
    expect((await waiting(ADA)).map((item) => item.id)).toEqual([first.id, second.id]);

    const sent: string[] = [];
    const send: SendRecord = async (_spaceId, payload) => {
      sent.push(payload.id);
      return { status: 201 };
    };
    expect(await flush(ADA, send, 10_000)).toEqual({ sent: 2, refused: 0, failed: false });
    expect(sent).toEqual([first.id, second.id]);
    expect(await waiting(ADA)).toEqual([]);
    // Bola's record is never sent under Ada's sign-in.
    expect(await waiting(BOLA)).toHaveLength(1);
  });

  it("stops at a dropped network and backs off, so later records never overtake earlier ones", async () => {
    const first = await keep(record());
    const second = await keep(record());
    let calls = 0;
    const down: SendRecord = async () => {
      calls += 1;
      throw new TypeError("Failed to fetch");
    };
    expect(await flush(ADA, down, 10_000)).toEqual({ sent: 0, refused: 0, failed: true });
    expect(calls).toBe(1);
    const after = await waiting(ADA);
    expect(after.map((item) => [item.id, item.status, item.attempts])).toEqual([
      [first.id, "pending", 1],
      [second.id, "pending", 1],
    ]);
    // While backing off, nothing is sent unless the network has just come back.
    expect(await flush(ADA, down, 10_001)).toMatchObject({ sent: 0, failed: false });
    expect(calls).toBe(1);
    const back: SendRecord = async () => ({ status: 201 });
    expect(await flush(ADA, back, 10_002, { force: true })).toMatchObject({ sent: 2 });
  });

  it("keeps a refused record with its reason until the person removes it; passing trouble only waits", async () => {
    const refused = await keep(record());
    const later = await keep(record());
    const answers: Record<string, Awaited<ReturnType<SendRecord>>> = {
      [refused.id]: { status: 409, error: { code: "BOOK_ARCHIVED", message: "This book is archived. Bring it back to add or change records." } },
      [later.id]: { status: 402, error: { code: "PLAN_LIMIT", message: "Your plan allows 100 records a day in this book." } },
    };
    const send: SendRecord = async (_spaceId, payload) => answers[payload.id]!;
    expect(await flush(ADA, send, 10_000)).toEqual({ sent: 0, refused: 1, failed: true });
    const [first, second] = await waiting(ADA);
    expect(first).toMatchObject({ id: refused.id, status: "rejected", error: { code: "BOOK_ARCHIVED" } });
    expect(second).toMatchObject({ id: later.id, status: "pending", attempts: 1, error: { code: "PLAN_LIMIT" } });

    // A waiting record can't be removed; a refused one can, by its own person only.
    expect(await removeRefused(ADA, later.id)).toBe(false);
    expect(await removeRefused(BOLA, refused.id)).toBe(false);
    expect(await removeRefused(ADA, refused.id)).toBe(true);
    expect((await waiting(ADA)).map((item) => item.id)).toEqual([later.id]);

    // A sign-in that ran out waits too.
    const signedOut: SendRecord = async () => ({ status: 401 });
    expect(await flush(ADA, signedOut, 10_000_000, { force: true })).toMatchObject({ failed: true });
    expect((await waiting(ADA))[0]).toMatchObject({ status: "pending", attempts: 2 });

    // So does a locked screen (ADR-125): never refused, sent once the person opens it.
    const locked: SendRecord = async () => ({ status: 423, error: { code: "SCREEN_LOCKED", message: "Bukzora is locked. Open it to go on." } });
    expect(await flush(ADA, locked, 20_000_000, { force: true })).toMatchObject({ refused: 0, failed: true });
    expect((await waiting(ADA))[0]).toMatchObject({ status: "pending", attempts: 3 });
  });
});
