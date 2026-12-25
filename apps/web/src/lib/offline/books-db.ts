/**
 * The phone's My Books storage (IndexedDB): records waiting to send (ADR-115) and receipts waiting to be uploaded and
 * read (ADR-128). One database, opened here only, so its version is set in one place.
 */
export const BOOKS_DB = "bukzora-books";
export const OUTBOX_STORE = "outbox";
export const RECEIPTS_STORE = "receipts";
const VERSION = 2;

export function available() {
  return typeof indexedDB !== "undefined";
}

export function openBooksDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BOOKS_DB, VERSION);
    request.onupgradeneeded = () => {
      for (const store of [OUTBOX_STORE, RECEIPTS_STORE]) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    // Another tab still has the old version open: it closes when told (below), and this one goes on.
    request.onblocked = () => undefined;
  });
}

/** Closes a connection when a newer version of the database is opened elsewhere, so the upgrade is never stuck. */
export async function withBooksDb<T>(use: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openBooksDb();
  db.onversionchange = () => db.close();
  try {
    return await use(db);
  } finally {
    db.close();
  }
}
