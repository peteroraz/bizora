import { sql, type SQL } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { DbExecutor } from "../../db/database.js";
import { coopAllocations } from "../../db/schema.js";
import { rowsOf } from "../pricing/rows.js";

/**
 * How verified money pays what members owe (ADR-136). Shared by rounds (money paid ahead is used as rounds are made)
 * and collections (verifying pays rounds).
 *
 * For each charge: what is charged (less any cancelling row) and what has been paid on it (its allocations, net of
 * any undone). What is still due is the difference. Only verified collections have allocations.
 */
export function chargesFor(spaceId: string): SQL {
  return sql`(
    SELECT o.id, o.round_id, o.member_id, o.kind,
      o.amount_minor + coalesce((SELECT sum(c.amount_minor) FROM coop_obligations c WHERE c.cancels_obligation_id = o.id), 0) AS charged,
      coalesce((SELECT sum(a.amount_minor) FROM coop_allocations a WHERE a.obligation_id = o.id), 0) AS paid
    FROM coop_obligations o WHERE o.space_id = ${spaceId}::uuid AND o.cancels_obligation_id IS NULL)`;
}

type Due = { obligationId: string; roundId: string; dueOn: string; dueMinor: bigint };

/** A member's charges with something still due, oldest round first. */
export async function duesOf(tx: DbExecutor, spaceId: string, memberId: string): Promise<Due[]> {
  const rows = rowsOf<{ id: string; round_id: string; due_on: string | Date; due: string }>(
    await tx.execute(sql`
      SELECT d.id, d.round_id, r.due_on, (d.charged - d.paid)::text AS due
      FROM ${chargesFor(spaceId)} d JOIN coop_rounds r ON r.id = d.round_id
      WHERE d.member_id = ${memberId}::uuid AND d.charged - d.paid > 0
      ORDER BY r.due_on, r.number`),
  );
  return rows.map((row) => ({ obligationId: row.id, roundId: row.round_id, dueOn: typeof row.due_on === "string" ? row.due_on.slice(0, 10) : row.due_on.toISOString().slice(0, 10), dueMinor: BigInt(row.due) }));
}

/**
 * Splits a verified collection across the member's charges: the rounds chosen first, in that order, then the oldest
 * unpaid. What is left is paid ahead (an advance) and used as later rounds are made. Allocations add up to the
 * collection exactly.
 */
export async function allocateCollection(tx: DbExecutor, input: { spaceId: string; collectionId: string; memberId: string; amountMinor: bigint; rounds?: string[] }) {
  const dues = await duesOf(tx, input.spaceId, input.memberId);
  const chosen = input.rounds ?? [];
  for (const roundId of chosen) {
    if (!dues.some((due) => due.roundId === roundId)) throw new ApiError("VALIDATION_FAILED", "A round you chose isn't owed by this member.", 400, [{ field: "rounds", message: roundId }]);
  }
  const order = [...chosen.flatMap((roundId) => dues.filter((due) => due.roundId === roundId)), ...dues.filter((due) => !chosen.includes(due.roundId))];
  let left = input.amountMinor;
  const rows: (typeof coopAllocations.$inferInsert)[] = [];
  for (const due of order) {
    if (left <= 0n) break;
    const take = due.dueMinor < left ? due.dueMinor : left;
    rows.push({ id: newId(), spaceId: input.spaceId, collectionId: input.collectionId, obligationId: due.obligationId, kind: "round", amountMinor: take });
    left -= take;
  }
  if (left > 0n) rows.push({ id: newId(), spaceId: input.spaceId, collectionId: input.collectionId, obligationId: null, kind: "advance", amountMinor: left });
  await tx.insert(coopAllocations).values(rows);
  return rows;
}

/**
 * Uses money members paid ahead for rounds made since: oldest advance first, oldest round first. Each use is two
 * rows on the same collection (less advance, more round), so every collection still adds up.
 */
export async function useAdvances(tx: DbExecutor, spaceId: string) {
  const advances = rowsOf<{ collection_id: string; member_id: string; left: string }>(
    await tx.execute(sql`
      SELECT a.collection_id, c.member_id, sum(a.amount_minor)::text AS left
      FROM coop_allocations a JOIN coop_collections c ON c.id = a.collection_id
      WHERE a.space_id = ${spaceId}::uuid AND a.kind = 'advance'
      GROUP BY a.collection_id, c.member_id, c.verified_at HAVING sum(a.amount_minor) > 0
      ORDER BY c.verified_at, a.collection_id`),
  );
  const members = [...new Set(advances.map((row) => row.member_id))];
  for (const memberId of members) {
    const dues = await duesOf(tx, spaceId, memberId);
    const rows: (typeof coopAllocations.$inferInsert)[] = [];
    for (const advance of advances.filter((row) => row.member_id === memberId)) {
      let left = BigInt(advance.left);
      while (left > 0n && dues.length) {
        const due = dues[0]!;
        const take = due.dueMinor < left ? due.dueMinor : left;
        rows.push({ id: newId(), spaceId, collectionId: advance.collection_id, obligationId: null, kind: "advance", amountMinor: -take });
        rows.push({ id: newId(), spaceId, collectionId: advance.collection_id, obligationId: due.obligationId, kind: "round", amountMinor: take });
        left -= take;
        due.dueMinor -= take;
        if (due.dueMinor === 0n) dues.shift();
      }
    }
    if (rows.length) await tx.insert(coopAllocations).values(rows);
  }
}
