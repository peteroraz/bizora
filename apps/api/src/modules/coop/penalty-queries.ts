import { sql } from "drizzle-orm";
import type { DbExecutor } from "../../db/database.js";
import { rowsOf } from "../pricing/rows.js";
import { chargesFor } from "./allocations.js";

/** Penalty queries shared by rounds (the five numbers) and penalties (ADR-137). */

type ToAddRow = {
  obligation_id: string;
  round_id: string;
  number: number;
  due_on: string | Date;
  member_id: string;
  member_no: number;
  name: string;
  phone: string | null;
  status: string;
  penalty: string;
  grace: number;
  unpaid: string;
  waiting: boolean;
};

/**
 * Rounds a member didn't pay in full by the end of the rules' days of grace, with no penalty added yet: the rules of
 * that round have a penalty, and the money received by then (by the day it was received, whenever it was checked) left
 * something unpaid. Paying late doesn't take a member off this list. Members with a contribution still waiting to be
 * checked are marked: it may have come in time.
 */
export async function penaltiesToAdd(tx: DbExecutor, spaceId: string, today: string, filter?: { memberId?: string; pairs?: { memberId: string; roundId: string }[] }) {
  const pairs = filter?.pairs;
  if (pairs && !pairs.length) return [];
  return rowsOf<ToAddRow>(
    await tx.execute(sql`
      SELECT * FROM (
        SELECT o.id AS obligation_id, r.id AS round_id, r.number, r.due_on, m.id AS member_id, m.member_no, m.name, m.phone, m.status,
          coalesce(v.rules->'penalty'->>'amountMinor', '0') AS penalty, coalesce((v.rules->'penalty'->>'graceDays')::int, 0) AS grace,
          (o.amount_minor + coalesce((SELECT sum(c.amount_minor) FROM coop_obligations c WHERE c.cancels_obligation_id = o.id), 0)
            - coalesce((SELECT sum(a.amount_minor) FROM coop_allocations a JOIN coop_collections x ON x.id = a.collection_id
                WHERE a.obligation_id = o.id AND x.received_on <= r.due_on + coalesce((v.rules->'penalty'->>'graceDays')::int, 0)), 0))::text AS unpaid,
          EXISTS (SELECT 1 FROM coop_collections x WHERE x.space_id = o.space_id AND x.member_id = o.member_id AND x.status = 'reported') AS waiting
        FROM coop_obligations o
        JOIN coop_rounds r ON r.id = o.round_id
        JOIN coop_rule_versions v ON v.id = r.rule_version_id
        JOIN coop_members m ON m.id = o.member_id
        WHERE o.space_id = ${spaceId}::uuid AND o.kind = 'contribution' AND o.cancels_obligation_id IS NULL
          AND coalesce(v.rules->'penalty'->>'amountMinor', '0')::bigint > 0
          AND r.due_on + coalesce((v.rules->'penalty'->>'graceDays')::int, 0) < ${today}::date
          AND NOT EXISTS (SELECT 1 FROM coop_obligations p WHERE p.round_id = o.round_id AND p.member_id = o.member_id AND p.kind = 'penalty' AND p.cancels_obligation_id IS NULL)
          ${filter?.memberId ? sql`AND o.member_id = ${filter.memberId}::uuid` : sql``}
          ${pairs ? sql`AND (o.member_id, o.round_id) IN (${sql.join(pairs.map((pair) => sql`(${pair.memberId}::uuid, ${pair.roundId}::uuid)`), sql`, `)})` : sql``}
      ) late WHERE unpaid::bigint > 0
      ORDER BY due_on, member_no
      LIMIT 1000`),
  );
}

/** Penalties still owed: by the group, or by one member. */
export async function penaltiesOwed(tx: DbExecutor, spaceId: string, memberId?: string) {
  const [row] = rowsOf<{ owed: string; count: number }>(
    await tx.execute(sql`
      SELECT coalesce(sum(d.charged - d.paid), 0)::text AS owed, count(*)::int AS count
      FROM ${chargesFor(spaceId, "penalty")} d WHERE d.charged - d.paid > 0 ${memberId ? sql`AND d.member_id = ${memberId}::uuid` : sql``}`),
  );
  return { owedMinor: row?.owed ?? "0", count: row?.count ?? 0 };
}
