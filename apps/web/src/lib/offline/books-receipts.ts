import type { ReceiptReading } from "@bizora/contracts";
import { available, RECEIPTS_STORE, withBooksDb } from "./books-db";
import { backoffDelay } from "./outbox";

/**
 * Receipts picked in My Books with no network (ADR-128). The file waits here, in IndexedDB on this phone. When the
 * network is back it is uploaded to the book and read, and then waits again, "ready to check", until the person
 * checks the record and saves it. Nothing goes into a book without them.
 *
 * - waiting: the file is on the phone, not uploaded yet.
 * - uploaded: the book has the file (it is no longer kept here); it waits to be read, for example when the day's
 *   reads or the AI credits have run out. The person can still type the record themselves, with the receipt attached.
 * - ready: read (or Bukzora couldn't read it, with the reason); the person checks and saves.
 * - refused: the book wouldn't take the file, with the reason. It stays until the person removes it.
 *
 * Receipts belong to the person who picked them, and only theirs are handled while they are signed in. A receipt
 * leaves this phone only when its record is saved or the person removes it.
 */
export type KeptReceipt = {
  id: string;
  userId: string;
  spaceId: string;
  /** Shown while waiting; never sent. */
  bookName: string;
  currency: string;
  name: string;
  type: string;
  size: number;
  /** The file itself, until the book has it. */
  file: Blob | null;
  savedAt: string;
  status: "waiting" | "uploaded" | "ready" | "refused";
  evidenceId: string | null;
  /** How many records of the book already have this receipt, when it was uploaded. */
  usedOn: number;
  reading: { id: string; fields: ReceiptReading } | null;
  /** Why it is still waiting, wasn't read, or was refused. */
  reason: { code: string; message: string } | null;
  attempts: number;
  nextAttemptAt: number;
};

type Answer<T> = { status: number; error?: { code: string; message: string } } & Partial<T>;
/** Uploads and reads for the sync; each throws when the network is down. */
export type ReceiptIo = {
  upload: (spaceId: string, file: Blob, name: string) => Promise<Answer<{ evidenceId: string; usedOn: number }>>;
  read: (spaceId: string, evidenceId: string) => Promise<Answer<{ reading: { id: string; fields: ReceiptReading } }>>;
};

/** Reading tries that failed on Bukzora's side (the AI was down, say) before the person is asked to type it. */
export const READ_TRIES = 5;

type Listener = () => void;
const listeners = new Set<Listener>();
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("bukzora-books-receipts") : null;
channel?.addEventListener("message", () => {
  for (const listener of listeners) listener();
});

function notify() {
  for (const listener of listeners) listener();
  channel?.postMessage("changed");
}

/** Called whenever kept receipts change, here or in another tab. */
export function subscribeReceipts(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function all(): Promise<KeptReceipt[]> {
  if (!available()) return [];
  return withBooksDb(async (db) => {
    const request = db.transaction(RECEIPTS_STORE, "readonly").objectStore(RECEIPTS_STORE).getAll();
    const items = await new Promise<KeptReceipt[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as KeptReceipt[]);
      request.onerror = () => reject(request.error);
    });
    return items.sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.id.localeCompare(b.id));
  });
}

/**
 * Changes one receipt in a single step, reading it fresh. A receipt removed meanwhile (its record saved in another
 * tab, say) stays removed: `change` is not called. Returning null deletes it.
 */
async function update(id: string, change: (item: KeptReceipt) => KeptReceipt | null) {
  let changed = false;
  await withBooksDb(async (db) => {
    const transaction = db.transaction(RECEIPTS_STORE, "readwrite");
    const store = transaction.objectStore(RECEIPTS_STORE);
    const request = store.get(id);
    request.onsuccess = () => {
      const item = request.result as KeptReceipt | undefined;
      if (!item) return;
      const next = change(item);
      if (next) store.put(next);
      else store.delete(id);
      changed = true;
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  });
  if (changed) notify();
  return changed;
}

/** Keeps a receipt on this phone, to be uploaded and read when the network is back. */
export async function keepReceipt(input: { id: string; userId: string; spaceId: string; bookName: string; currency: string; name: string; file: Blob }, now = Date.now()) {
  if (!available()) throw new Error("This browser cannot keep receipts with no network.");
  const item: KeptReceipt = {
    id: input.id,
    userId: input.userId,
    spaceId: input.spaceId,
    bookName: input.bookName,
    currency: input.currency,
    name: input.name.slice(0, 200) || "receipt",
    type: input.file.type || "application/octet-stream",
    size: input.file.size,
    file: input.file,
    savedAt: new Date(now).toISOString(),
    status: "waiting",
    evidenceId: null,
    usedOn: 0,
    reading: null,
    reason: null,
    attempts: 0,
    nextAttemptAt: 0,
  };
  await withBooksDb(async (db) => {
    const transaction = db.transaction(RECEIPTS_STORE, "readwrite");
    // Saving the same receipt again changes nothing.
    const store = transaction.objectStore(RECEIPTS_STORE);
    const request = store.get(item.id);
    request.onsuccess = () => {
      if (!request.result) store.put(item);
    };
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  });
  notify();
  return item;
}

/** This person's receipts on this phone, oldest first; for one book when `spaceId` is given. */
export async function keptReceipts(userId: string, spaceId?: string) {
  return (await all()).filter((item) => item.userId === userId && (!spaceId || item.spaceId === spaceId));
}

export async function keptReceipt(userId: string, id: string) {
  return (await all()).find((item) => item.id === id && item.userId === userId) ?? null;
}

/** Takes a receipt off this phone: its record was saved, or the person chose to remove it. */
export async function removeReceipt(userId: string, id: string) {
  let mine = false;
  await update(id, (item) => {
    mine = item.userId === userId;
    return mine ? null : item;
  });
  return mine;
}

/** Answers that mean "try again later" rather than the book's answer; 423 is a locked screen (ADR-125). */
function passing(status: number) {
  return status === 401 || status === 402 || status === 408 || status === 423 || status === 425 || status === 429 || status >= 500;
}

const reasonOf = (answer: { status: number; error?: { code: string; message: string } }) => answer.error ?? { code: `HTTP_${answer.status}`, message: "" };

/**
 * Uploads and reads this person's waiting receipts, oldest first. Stops at the first network failure or passing
 * trouble (signed out, the day's reads used up) and backs off; the receipts wait.
 */
export async function processReceipts(userId: string, io: ReceiptIo, now: number = Date.now(), options: { force?: boolean } = {}) {
  const due = (await all()).filter((item) => item.userId === userId && (item.status === "waiting" || item.status === "uploaded"));
  if (due.length === 0 || (!options.force && due.every((item) => item.nextAttemptAt > now))) return { ready: 0, failed: false };
  let ready = 0;
  const later = async (rest: KeptReceipt[], reason: KeptReceipt["reason"]) => {
    for (const [index, entry] of rest.entries())
      await update(entry.id, (item) => {
        const attempts = item.attempts + 1;
        return { ...item, attempts, nextAttemptAt: now + backoffDelay(attempts), reason: index === 0 && reason ? reason : item.reason };
      });
  };
  for (const [index, start] of due.entries()) {
    if (!options.force && start.nextAttemptAt > now) continue;
    let item: KeptReceipt | null = start;
    if (item.status === "waiting") {
      let answer: Awaited<ReturnType<ReceiptIo["upload"]>> | null;
      try {
        answer = item.file ? await io.upload(item.spaceId, item.file, item.name) : { status: 400, error: { code: "NO_FILE", message: "" } };
      } catch {
        answer = null;
      }
      if (!answer || passing(answer.status)) {
        await later(due.slice(index), answer ? reasonOf(answer) : null);
        return { ready, failed: true };
      }
      const uploaded = answer.status >= 200 && answer.status < 300 && answer.evidenceId ? answer : null;
      const refusal = reasonOf(answer);
      const after: { item: KeptReceipt | null } = { item: null };
      await update(item.id, (current) => {
        after.item = uploaded
          ? { ...current, status: "uploaded", file: null, evidenceId: uploaded.evidenceId ?? null, usedOn: uploaded.usedOn ?? 0, reason: null, attempts: 0, nextAttemptAt: 0 }
          : { ...current, status: "refused", file: null, reason: refusal };
        return after.item;
      });
      item = after.item;
      if (!item || item.status !== "uploaded") continue;
    }
    if (!item.evidenceId) continue;
    let answer: Awaited<ReturnType<ReceiptIo["read"]>> | null;
    try {
      answer = await io.read(item.spaceId, item.evidenceId);
    } catch {
      answer = null;
    }
    // No network, signed out, too many requests, or the day's reads or AI credits used up: everything waits. The
    // person can type the record meanwhile, with the receipt attached.
    if (!answer || (passing(answer.status) && answer.status < 500)) {
      await later(due.slice(index), answer ? reasonOf(answer) : null);
      return { ready, failed: true };
    }
    const reason = reasonOf(answer);
    const reading = answer.status >= 200 && answer.status < 300 ? (answer.reading ?? null) : null;
    // Bukzora's side failed (the AI was down, say): tried again later, a few times, then handed to the person.
    if (!reading && answer.status >= 500 && item.attempts + 1 < READ_TRIES) {
      await later([item], reason);
      continue;
    }
    // Read; or the book's answer (reading is off, say), and the person types it with the receipt attached.
    if (await update(item.id, (current) => ({ ...current, status: "ready", reading, reason: reading ? null : reason, attempts: 0, nextAttemptAt: 0 }))) ready += 1;
  }
  return { ready, failed: false };
}

/**
 * Keeps trying to upload and read this person's waiting receipts: when the network comes back, when the app comes back
 * to the front, and every 30 seconds. One tab at a time does it, so a receipt is never uploaded twice at once.
 */
export function startReceiptSync(userId: string, io: ReceiptIo) {
  let running = false;
  const once = (force: boolean) => processReceipts(userId, io, Date.now(), { force }).catch(() => undefined);
  const run = async (force = false) => {
    if (running || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    running = true;
    try {
      const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
      if (locks) await locks.request("bukzora-books-receipts", { ifAvailable: true }, async (lock) => (lock ? once(force) : undefined));
      else await once(force);
    } finally {
      running = false;
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") void run();
  };
  const onOnline = () => void run(true);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  const timer = window.setInterval(() => void run(), 30_000);
  void run(true);
  return () => {
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(timer);
  };
}
