import { sql } from "drizzle-orm";
import type { DbExecutor } from "../../db/database.js";
import { rowsOf } from "../pricing/rows.js";

/**
 * What the live Money in records pay on collection lines (ADR-143). A removed or corrected record stops counting the
 * moment its cancelling record exists; a corrected one counts through its replacement, which names the same line.
 */
export const LIVE_PAYMENT = sql`e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_entry_id = e.id)`;

export async function paidOnDues(tx: DbExecutor, dueIds: string[]) {
  const paid = new Map<string, bigint>();
  if (dueIds.length === 0) return paid;
  const rows = rowsOf<{ due_id: string; paid: string }>(
    await tx.execute(sql`
      SELECT e.collection_due_id AS due_id, sum(e.amount_minor)::text AS paid FROM book_entries e
      WHERE e.collection_due_id IN (${sql.join(dueIds.map((id) => sql`${id}::uuid`), sql`, `)}) AND ${LIVE_PAYMENT}
      GROUP BY e.collection_due_id`),
  );
  for (const row of rows) paid.set(row.due_id, BigInt(row.paid));
  return paid;
}
