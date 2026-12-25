import "fake-indexeddb/auto";
import type { ReceiptReading } from "@bizora/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { keepReceipt, keptReceipt, keptReceipts, processReceipts, READ_TRIES, removeReceipt, type ReceiptIo } from "./books-receipts";
import { keep, waiting } from "./books-outbox";

const ADA = "00000000-0000-4000-8000-00000000000a";
const BOLA = "00000000-0000-4000-8000-00000000000b";
const BOOK = "00000000-0000-4000-8000-0000000000b1";
const EVIDENCE = "00000000-0000-4000-8000-0000000000e1";
const READING = { id: "00000000-0000-4000-8000-0000000000f1", fields: { amount: { value: "2500000", confidence: "sure" } } as unknown as ReceiptReading };

let counter = 0;
const receipt = (userId = ADA) => {
  counter += 1;
  return { id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`, userId, spaceId: BOOK, bookName: "Home", currency: "NGN", name: "gtb.jpg", file: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" }) };
};

/** A fake book: records what was uploaded and read, and answers as told. */
function book(answers: { upload?: () => Promise<Awaited<ReturnType<ReceiptIo["upload"]>>>; read?: () => Promise<Awaited<ReturnType<ReceiptIo["read"]>>> } = {}) {
  const calls = { uploads: [] as string[], reads: [] as string[] };
  const io: ReceiptIo = {
    upload: async (_space, _file, name) => {
      calls.uploads.push(name);
      return answers.upload ? answers.upload() : { status: 201, evidenceId: EVIDENCE, usedOn: 0 };
    },
    read: async (_space, evidenceId) => {
      calls.reads.push(evidenceId);
      return answers.read ? answers.read() : { status: 200, reading: READING };
    },
  };
  return { io, calls };
}

const offline = async (): Promise<never> => {
  throw new TypeError("Failed to fetch");
};

describe("My Books receipts kept with no network (ADR-128)", () => {
  beforeEach(async () => {
    for (const userId of [ADA, BOLA]) for (const item of await keptReceipts(userId)) await removeReceipt(userId, item.id);
  });

  it("keeps the file on the phone, uploads and reads it when the network is back, then waits for the person", async () => {
    const kept = await keepReceipt(receipt());
    expect((await keptReceipt(ADA, kept.id))?.status).toBe("waiting");
    expect((await keptReceipt(ADA, kept.id))?.file?.size).toBe(3);

    const { io, calls } = book();
    expect(await processReceipts(ADA, io)).toEqual({ ready: 1, failed: false });
    const ready = await keptReceipt(ADA, kept.id);
    expect(ready).toMatchObject({ status: "ready", evidenceId: EVIDENCE, reading: READING, file: null });
    expect(calls).toEqual({ uploads: ["gtb.jpg"], reads: [EVIDENCE] });
    // Nothing is saved to the book: it stays until the person checks the record and saves it.
    await processReceipts(ADA, io, Date.now(), { force: true });
    expect(calls.uploads).toHaveLength(1);
    expect(await removeReceipt(ADA, kept.id)).toBe(true);
    expect(await keptReceipts(ADA)).toEqual([]);
  });

  it("keeps waiting, file and all, while there is no network", async () => {
    const kept = await keepReceipt(receipt());
    const { io } = book({ upload: offline });
    expect(await processReceipts(ADA, io)).toEqual({ ready: 0, failed: true });
    const still = await keptReceipt(ADA, kept.id);
    expect(still).toMatchObject({ status: "waiting", attempts: 1 });
    expect(still?.file?.size).toBe(3);
    expect(still!.nextAttemptAt).toBeGreaterThan(Date.now());
  });

  it("waits to be read when the day's reads are used up, and the person can type it meanwhile", async () => {
    const kept = await keepReceipt(receipt());
    const { io } = book({ read: async () => ({ status: 402, error: { code: "PLAN_LIMIT", message: "You have used today's 20 receipt reads." } }) });
    expect(await processReceipts(ADA, io)).toEqual({ ready: 0, failed: true });
    expect(await keptReceipt(ADA, kept.id)).toMatchObject({ status: "uploaded", evidenceId: EVIDENCE, file: null, reason: { message: "You have used today's 20 receipt reads." } });

    // Tomorrow: read, without uploading again.
    const tomorrow = book();
    await processReceipts(ADA, tomorrow.io, Date.now(), { force: true });
    expect(tomorrow.calls).toEqual({ uploads: [], reads: [EVIDENCE] });
    expect((await keptReceipt(ADA, kept.id))?.status).toBe("ready");
  });

  it("tries a failed read a few times, then hands it to the person to type, with the reason", async () => {
    const kept = await keepReceipt(receipt());
    const { io, calls } = book({ read: async () => ({ status: 502, error: { code: "AI_FAILED", message: "The receipt could not be read just now." } }) });
    for (let round = 0; round < READ_TRIES; round += 1) await processReceipts(ADA, io, Date.now(), { force: true });
    expect(calls.reads).toHaveLength(READ_TRIES);
    expect(await keptReceipt(ADA, kept.id)).toMatchObject({ status: "ready", reading: null, evidenceId: EVIDENCE, reason: { code: "AI_FAILED" } });
  });

  it("keeps a file the book refused, with the reason, until the person removes it", async () => {
    const kept = await keepReceipt(receipt());
    const { io } = book({ upload: async () => ({ status: 415, error: { code: "FILE_TYPE", message: "Upload a photo or a PDF." } }) });
    await processReceipts(ADA, io);
    expect(await keptReceipt(ADA, kept.id)).toMatchObject({ status: "refused", reason: { message: "Upload a photo or a PDF." } });
    await processReceipts(ADA, book().io, Date.now(), { force: true });
    expect((await keptReceipt(ADA, kept.id))?.status).toBe("refused");
  });

  it("handles only the signed-in person's receipts, and only they can remove theirs", async () => {
    const mine = await keepReceipt(receipt(ADA));
    const theirs = await keepReceipt(receipt(BOLA));
    const { calls, io } = book();
    await processReceipts(ADA, io);
    expect(calls.uploads).toHaveLength(1);
    expect((await keptReceipt(BOLA, theirs.id))?.status).toBe("waiting");
    expect(await keptReceipts(ADA)).toHaveLength(1);
    expect(await removeReceipt(ADA, theirs.id)).toBe(false);
    expect(await keptReceipt(BOLA, theirs.id)).not.toBeNull();
    expect(await keptReceipt(BOLA, mine.id)).toBeNull();
  });

  it("doesn't bring back a receipt removed while it was being read", async () => {
    const kept = await keepReceipt(receipt());
    const { io } = book({
      read: async () => {
        await removeReceipt(ADA, kept.id);
        return { status: 200, reading: READING };
      },
    });
    expect(await processReceipts(ADA, io)).toEqual({ ready: 0, failed: false });
    expect(await keptReceipt(ADA, kept.id)).toBeNull();
  });

  it("shares the phone's My Books storage with waiting records", async () => {
    const id = "00000000-0000-4000-8000-0000000000c1";
    await keep({ id, userId: ADA, spaceId: BOOK, bookName: "Home", currency: "NGN", personName: null, payload: { id, kind: "out", amountMinor: "100", occurredAt: "2026-12-25T10:00:00.000Z" } });
    await keepReceipt(receipt());
    expect(await waiting(ADA)).toHaveLength(1);
    expect(await keptReceipts(ADA)).toHaveLength(1);
  });
});
