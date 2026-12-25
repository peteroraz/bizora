import { Inject, Injectable } from "@nestjs/common";
import type { MyBooksMeasures, PilotFeedbackAnswer, PilotFeedbackTally } from "@bizora/contracts";
import { sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/database.js";
import { DB } from "../../tokens.js";
import { costDay, nanosToMicros } from "../costs/cost-math.js";
import { type Accepted, type ReadField, readingVerdict } from "./reading-accuracy.js";

type Row = Record<string, unknown>;
const rowsOf = (result: unknown) => (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
const count = (value: unknown) => Number(value ?? 0);
/** Postgres writes times as "2026-11-23 02:08:38.95+00"; the portal gets ISO 8601. */
const iso = (value: unknown) => {
  if (value === null || value === undefined) return null;
  const parsed = new Date(String(value).replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
};

const DAY_MS = 86_400_000;
/** Someone switched on, or with a book, for this long with nothing done yet is worth a call. */
const CALL_AFTER_DAYS = 2;
/** Someone whose last record is this old is quiet. */
const QUIET_DAYS = 7;
/** Readings compared for accuracy in one go; the pilot has far fewer. */
const MAX_READINGS = 5000;

/** A record someone added: not the cancelling half of a correction, not its replacement, not a copy made by a move. */
const ADDED = sql`e.reverses_entry_id IS NULL AND e.replaces_entry_id IS NULL AND e.source <> 'moved'`;

/**
 * My Books pilot measures for Bukzora staff (ADR-124): who is using it, how often, how right the AI reads are, how
 * many confirmation links are answered, and what the reads cost. Counts and names of the people only: no amounts, no
 * book contents, nothing anyone typed in their books. The one exception is what people wrote to Bukzora in answer to
 * the pilot question (ADR-129), which says the team reads it.
 */
@Injectable()
export class AdminMyBooksMeasuresService {
  constructor(@Inject(DB) private readonly db: AppDatabase) {}

  async overview(rawDays: unknown, now = new Date()): Promise<MyBooksMeasures> {
    const days = Math.min(90, Math.max(1, Number.parseInt(String(rawDays ?? "14"), 10) || 14));
    const since = new Date(now.getTime() - days * DAY_MS).toISOString();
    const fourWeeks = new Date(now.getTime() - 28 * DAY_MS).toISOString();
    const threeDays = new Date(now.getTime() - 3 * DAY_MS).toISOString();
    const nowText = now.toISOString();
    const month = `${costDay(now).slice(0, 7)}-01`;

    // Everyone in the pilot: switched on now, or with a book (someone switched off keeps their books).
    const people = rowsOf(
      await this.db.execute(sql`
        WITH pilot AS (
          SELECT f.user_id FROM user_features f WHERE f.feature = 'my_books' AND f.enabled
          UNION
          SELECT m.user_id FROM space_members m JOIN spaces s ON s.id = m.space_id WHERE s.kind = 'book' AND m.status = 'active'
        )
        SELECT u.id::text AS id, u.display_name AS name, u.email,
          coalesce(f.enabled, false) AS switched_on, f.updated_at::text AS switched_at,
          (SELECT min(s.created_at)::text FROM spaces s JOIN space_members m ON m.space_id = s.id WHERE m.user_id = u.id AND s.kind = 'book') AS first_book_at,
          (SELECT count(*) FROM spaces s JOIN space_members m ON m.space_id = s.id WHERE m.user_id = u.id AND m.status = 'active' AND s.kind = 'book' AND s.status <> 'closed') AS books,
          (SELECT count(*) FROM book_entries e WHERE e.created_by_user_id = u.id AND ${ADDED} AND e.created_at >= ${since}::timestamptz) AS records,
          (SELECT count(DISTINCT floor(extract(epoch FROM (${nowText}::timestamptz - e.created_at)) / 604800)) FROM book_entries e
             WHERE e.created_by_user_id = u.id AND ${ADDED} AND e.created_at >= ${fourWeeks}::timestamptz) AS weeks_active,
          (SELECT max(e.created_at)::text FROM book_entries e WHERE e.created_by_user_id = u.id AND ${ADDED}) AS last_record_at,
          (SELECT count(*) FROM evidence_extractions x WHERE x.created_by_user_id = u.id AND x.target = 'transfer_receipt' AND x.created_at >= ${since}::timestamptz) AS receipt_reads,
          (SELECT count(*) FROM evidence_extractions x WHERE x.created_by_user_id = u.id AND x.target = 'money_record_voice' AND x.created_at >= ${since}::timestamptz) AS voice_reads,
          (SELECT count(*) FROM confirmation_requests r JOIN spaces s ON s.id = r.space_id WHERE s.kind = 'book' AND r.created_by_user_id = u.id AND r.created_at >= ${since}::timestamptz) AS links_made,
          (SELECT count(*) FROM confirmation_requests r JOIN spaces s ON s.id = r.space_id JOIN confirmation_answers a ON a.request_id = r.id
             WHERE s.kind = 'book' AND r.created_by_user_id = u.id AND r.created_at >= ${since}::timestamptz) AS links_answered,
          (SELECT c.used_nanos::text FROM ai_credits c WHERE c.scope = 'user' AND c.scope_id = u.id AND c.month = ${month}::date) AS ai_nanos,
          (SELECT max(e.created_at) >= (${month}::date::timestamp AT TIME ZONE 'Africa/Lagos') FROM book_entries e WHERE e.created_by_user_id = u.id) AS active_this_month
        FROM pilot p JOIN users u ON u.id = p.user_id
        LEFT JOIN user_features f ON f.user_id = u.id AND f.feature = 'my_books'
        ORDER BY u.display_name`),
    );

    const [records] = rowsOf(
      await this.db.execute(sql`
        SELECT count(*) FILTER (WHERE ${ADDED}) AS added,
          count(*) FILTER (WHERE e.replaces_entry_id IS NOT NULL) AS corrected,
          count(*) FILTER (WHERE e.reverses_entry_id IS NOT NULL AND e.moved_to_space_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM book_entries r WHERE r.replaces_entry_id = e.reverses_entry_id)) AS removed
        FROM book_entries e JOIN spaces s ON s.id = e.space_id
        WHERE s.kind = 'book' AND e.created_at >= ${since}::timestamptz`),
    );

    const readings = rowsOf(
      await this.db.execute(sql`
        SELECT x.target, x.fields, x.accepted_fields, s.time_zone FROM evidence_extractions x JOIN spaces s ON s.id = x.space_id
        WHERE s.kind = 'book' AND x.created_at >= ${since}::timestamptz ORDER BY x.created_at DESC LIMIT ${MAX_READINGS}`),
    );
    const accuracy = (target: string) => {
      const mine = readings.filter((row) => row.target === target);
      const result = { reads: mine.length, saved: 0, noneWrong: 0, fields: 0, wrong: 0, checked: 0, checkedRight: 0 };
      for (const row of mine) {
        if (!row.accepted_fields) continue;
        const verdict = readingVerdict(target, parse<Record<string, ReadField>>(row.fields), parse<Accepted>(row.accepted_fields), String(row.time_zone));
        result.saved += 1;
        if (verdict.wrong === 0) result.noneWrong += 1;
        result.fields += verdict.fields;
        result.wrong += verdict.wrong;
        result.checked += verdict.checked;
        result.checkedRight += verdict.checkedRight;
      }
      return result;
    };

    const [links] = rowsOf(
      await this.db.execute(sql`
        SELECT count(*) AS made, count(a.id) AS answered,
          count(*) FILTER (WHERE r.created_at <= ${threeDays}::timestamptz) AS due,
          count(a.id) FILTER (WHERE r.created_at <= ${threeDays}::timestamptz AND a.answered_at <= r.created_at + interval '3 days') AS in_three
        FROM confirmation_requests r JOIN spaces s ON s.id = r.space_id LEFT JOIN confirmation_answers a ON a.request_id = r.id
        WHERE s.kind = 'book' AND r.created_at >= ${since}::timestamptz`),
    );

    const list = people.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      email: row.email ? String(row.email) : null,
      switchedOn: row.switched_on === true,
      startedAt: iso(row.first_book_at),
      books: count(row.books),
      records: count(row.records),
      weeksActive: Math.min(4, count(row.weeks_active)),
      lastRecordAt: iso(row.last_record_at),
      receiptReads: count(row.receipt_reads),
      voiceReads: count(row.voice_reads),
      linksMade: count(row.links_made),
      linksAnswered: count(row.links_answered),
      aiMicros: nanosToMicros(BigInt(String(row.ai_nanos ?? "0"))).toString(),
      switchedAt: iso(row.switched_at),
      activeThisMonth: row.active_this_month === true || BigInt(String(row.ai_nanos ?? "0")) > 0n,
    }));

    const daysSince = (at: string | null) => (at ? Math.floor((now.getTime() - new Date(at).getTime()) / DAY_MS) : 0);
    const calls = list
      .map((person) => {
        if (person.books === 0) return person.switchedOn && daysSince(person.switchedAt) >= CALL_AFTER_DAYS ? { reason: "noBook" as const, days: daysSince(person.switchedAt), person } : null;
        if (!person.lastRecordAt) return daysSince(person.startedAt) >= CALL_AFTER_DAYS ? { reason: "noRecord" as const, days: daysSince(person.startedAt), person } : null;
        return daysSince(person.lastRecordAt) >= QUIET_DAYS ? { reason: "quiet" as const, days: daysSince(person.lastRecordAt), person } : null;
      })
      .filter((call) => call !== null)
      .sort((a, b) => b.days - a.days)
      .slice(0, 100)
      .map((call) => ({ id: call.person.id, name: call.person.name, reason: call.reason, days: call.days, lastRecordAt: call.person.lastRecordAt }));

    // The week-2 and week-4 question (ADR-129): answers counted, the latest comments to read.
    const tally = (): PilotFeedbackTally => ({ very: 0, somewhat: 0, not_yet: 0, skipped: 0 });
    const feedback = { week2: tally(), week4: tally(), comments: [] as MyBooksMeasures["feedback"]["comments"] };
    for (const row of rowsOf(await this.db.execute(sql`SELECT week, answer, count(*) AS n FROM pilot_feedback WHERE product = 'my_books' GROUP BY week, answer`))) {
      const week = Number(row.week) === 4 ? feedback.week4 : feedback.week2;
      const answer = String(row.answer) as PilotFeedbackAnswer;
      if (answer in week) week[answer] = count(row.n);
    }
    feedback.comments = rowsOf(
      await this.db.execute(sql`
        SELECT f.id::text AS id, f.user_id::text AS user_id, u.display_name AS name, f.week, f.answer, f.comment, f.created_at::text AS at
        FROM pilot_feedback f JOIN users u ON u.id = f.user_id
        WHERE f.product = 'my_books' AND f.comment IS NOT NULL
        ORDER BY f.created_at DESC LIMIT 50`),
    ).map((row) => ({ id: String(row.id), userId: String(row.user_id), name: String(row.name), week: Number(row.week) === 4 ? 4 : 2, answer: String(row.answer) as PilotFeedbackAnswer, comment: String(row.comment), at: iso(row.at) ?? "" }));

    const longEnough = list.filter((person) => person.startedAt !== null && new Date(person.startedAt).getTime() <= now.getTime() - 28 * DAY_MS);
    const used = list.reduce((sum, person) => sum + BigInt(person.aiMicros), 0n);
    const activePeople = list.filter((person) => person.activeThisMonth).length;

    return {
      days,
      since,
      month: month.slice(0, 7),
      totals: {
        people: list.length,
        withBook: list.filter((person) => person.books > 0).length,
        activeInPeriod: list.filter((person) => person.records > 0).length,
        records: { added: count(records?.added), corrected: count(records?.corrected), removed: count(records?.removed) },
        steady: { people: longEnough.filter((person) => person.weeksActive >= 3).length, of: longEnough.length },
        receipts: accuracy("transfer_receipt"),
        voice: accuracy("money_record_voice"),
        links: { made: count(links?.made), answered: count(links?.answered), due: count(links?.due), answeredIn3Days: count(links?.in_three) },
        ai: { usedMicros: used.toString(), activePeople, perActivePersonMicros: activePeople ? (used / BigInt(activePeople)).toString() : "0" },
      },
      calls,
      feedback,
      people: list.map(({ switchedAt: _switchedAt, activeThisMonth: _active, ...person }) => person),
    };
  }
}

function parse<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
