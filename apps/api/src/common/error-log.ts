import { lt, sql } from "drizzle-orm";
import type { Logger } from "pino";
import type { AppDatabase } from "../db/database.js";
import { errorEvents } from "../db/schema.js";
import type { ErrorRecord } from "./errors.js";
import { newId } from "./ids.js";

/** How long support can look a code up (ADR-086). */
export const ERROR_DAYS = 30;

/** "Sign in again" and "not found" while reading are everyday noise, not something anyone reports. */
export function worthKeeping(record: Pick<ErrorRecord, "status" | "method">) {
  if (record.status === 401) return false;
  if (record.status === 404 && (record.method === "GET" || record.method === "HEAD")) return false;
  return record.status >= 400;
}

/**
 * Keeps error answers for support under their code (ADR-086): written after the answer is chosen, never awaited, and a
 * failure to write is only logged. Now and then it also clears what is older than 30 days.
 */
export function errorKeeper(db: AppDatabase, logger: Pick<Logger, "warn">, random = Math.random) {
  return (record: ErrorRecord) => {
    if (!worthKeeping(record)) return;
    void db
      .insert(errorEvents)
      .values({
        id: newId(),
        code: record.correlationId.slice(0, 8).padEnd(8, "-"),
        correlationId: record.correlationId.slice(0, 80),
        status: record.status,
        errorCode: record.errorCode.slice(0, 60),
        message: record.message.slice(0, 500),
        method: record.method.slice(0, 8),
        path: record.path.slice(0, 200),
        tenantId: record.tenantId,
        userId: record.userId,
        userAgent: record.userAgent?.slice(0, 300) ?? null,
      })
      .then(async () => {
        if (random() < 0.005) await db.delete(errorEvents).where(lt(errorEvents.createdAt, sql`now() - make_interval(days => ${ERROR_DAYS})`));
      })
      .catch((error: unknown) => logger.warn({ err: error instanceof Error ? error.message : String(error) }, "error answer not kept for support"));
  };
}
