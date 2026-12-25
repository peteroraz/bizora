import { backoffDelay } from "./outbox";

/**
 * My Books records saved with no network (ADR-115). They wait here, in IndexedDB on this phone, until the book takes
 * them. Kept apart from the shop's outbox (ADR-012): a person's books are not a business's work.
 *
 * - Every record's id was made on the phone, and the API saves a record once however often it is sent (ADR-114).
 * - Records belong to the person who made them; only that person's are sent while they are signed in.
 * - Sent oldest first. A dropped network stops the round and backs off, so later records never overtake earlier ones.
 * - The book has the last word. A refused record stays on the phone, with the reason, until the person removes it.
 *   Nothing is ever dropped without them seeing it.
 */
export type WaitingRecord = {
  id: string;
  userId: string;
  spaceId: string;
  /** Shown while waiting; never sent. */
  bookName: string;
  currency: string;
  personName: string | null;
  /** The record exactly as it will be sent to POST /api/v1/books/:spaceId/entries. */
  payload: { id: string; kind: string; amountMinor: string; occurredAt: string } & Record<string, unknown>;
  savedAt: string;
  status: "pending" | "rejected";
  attempts: number;
  nextAttemptAt: number;
  error: { code: string; message: string } | null;
};

/** Sends one record. Returns the HTTP status and, when refused, the reason; throws when the network is down. */
export type SendRecord = (spaceId: string, payload: WaitingRecord["payload"]) => Promise<{ status: number; error?: { code: string; message: string } }>;

const DB_NAME = "bukzora-books";
const STORE = "outbox";
const DB_VERSION = 1;

type Listener = () => void;
const listeners = new Set<Listener>();
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("bukzora-books-outbox") : null;
channel?.addEventListener("message", () => {
  for (const listener of listeners) listener();
});

function notify() {
  for (const listener of listeners) listener();
  channel?.postMessage("changed");
}

/** Called whenever waiting records change, here or in another tab. */
export function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function available() {
  return typeof indexedDB !== "undefined";
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function all(): Promise<WaitingRecord[]> {
  if (!available()) return [];
  const db = await open();
  try {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    const items = await new Promise<WaitingRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as WaitingRecord[]);
      request.onerror = () => reject(request.error);
    });
    return items.sort((a, b) => a.savedAt.localeCompare(b.savedAt) || a.id.localeCompare(b.id));
  } finally {
    db.close();
  }
}

async function write(change: (store: IDBObjectStore) => void) {
  const db = await open();
  try {
    const transaction = db.transaction(STORE, "readwrite");
    change(transaction.objectStore(STORE));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
  notify();
}

/** Keeps a record on this phone until the book takes it. Saving the same record again changes nothing. */
export async function keep(record: Omit<WaitingRecord, "status" | "attempts" | "nextAttemptAt" | "error" | "savedAt">, now = Date.now()) {
  if (!available()) throw new Error("This browser cannot keep records with no network.");
  const existing = (await all()).find((item) => item.id === record.id);
  if (existing) return existing;
  const item: WaitingRecord = { ...record, savedAt: new Date(now).toISOString(), status: "pending", attempts: 0, nextAttemptAt: 0, error: null };
  await write((store) => store.put(item));
  return item;
}

/** This person's waiting and refused records, oldest first; for one book when `spaceId` is given. */
export async function waiting(userId: string, spaceId?: string) {
  return (await all()).filter((item) => item.userId === userId && (!spaceId || item.spaceId === spaceId));
}

/** Removes a refused record the person has read and chosen to drop. Waiting records can't be removed this way. */
export async function removeRefused(userId: string, id: string) {
  const item = (await all()).find((entry) => entry.id === id && entry.userId === userId);
  if (!item || item.status !== "rejected") return false;
  await write((store) => store.delete(id));
  return true;
}

/**
 * Whether an answer is passing trouble (try again later) rather than the book's answer (kept as refused). A sign-in
 * that has run out (401), the plan's daily limit (402, which resets tomorrow) and a locked screen (423, ADR-125: the
 * record goes once the person opens it) are passing: the record waits.
 */
function passing(status: number) {
  return status === 401 || status === 402 || status === 408 || status === 423 || status === 425 || status === 429 || status >= 500;
}

/** Sends this person's waiting records, oldest first. Stops at the first network failure or passing trouble and backs off. */
export async function flush(userId: string, send: SendRecord, now: number = Date.now(), options: { force?: boolean } = {}) {
  const due = (await all()).filter((item) => item.userId === userId && item.status === "pending");
  if (due.length === 0 || (!options.force && due.some((item) => item.nextAttemptAt > now))) return { sent: 0, refused: 0, failed: false };
  let sent = 0;
  let refused = 0;
  for (const [index, item] of due.entries()) {
    let answer: Awaited<ReturnType<SendRecord>> | null;
    try {
      answer = await send(item.spaceId, item.payload);
    } catch {
      answer = null;
    }
    if (!answer || passing(answer.status)) {
      const rest = due.slice(index);
      await write((store) =>
        rest.forEach((entry) => {
          const attempts = entry.attempts + 1;
          // The reason it is still waiting is kept for the screen (the daily limit, say); it stays a waiting record.
          store.put({ ...entry, attempts, nextAttemptAt: now + backoffDelay(attempts), error: entry.id === item.id && answer?.error ? answer.error : entry.error });
        }),
      );
      return { sent, refused, failed: true };
    }
    if (answer.status >= 200 && answer.status < 300) {
      await write((store) => store.delete(item.id));
      sent += 1;
    } else {
      await write((store) => store.put({ ...item, status: "rejected", error: answer.error ?? { code: `HTTP_${answer.status}`, message: "" } }));
      refused += 1;
    }
  }
  return { sent, refused, failed: false };
}

/**
 * Keeps trying to send this person's waiting records: when the browser comes back online, when the app comes back to
 * the front, and every 30 seconds. Returns a function that stops it.
 */
export function startBooksSync(userId: string, send: SendRecord) {
  let running = false;
  const run = async (force = false) => {
    if (running || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    running = true;
    try {
      await flush(userId, send, Date.now(), { force });
    } catch {
      // Storage trouble: the next tick tries again.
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
