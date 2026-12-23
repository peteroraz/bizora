import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  BOOK_RECEIPTS_ZIP_MAX_BYTES,
  BOOK_RECEIPTS_ZIP_MAX_FILES,
  BOOK_STATEMENT_MAX_RECORDS,
  bookPeriodSchema,
  currencyDigits,
  type BookEntryKind,
  type BookPeriod,
  type BookReport,
  type BookStatement,
} from "@bizora/contracts";
import { sql, type SQL } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { DbExecutor } from "../../db/database.js";
import { EvidenceService } from "../evidence/evidence.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { SpacesService } from "../spaces/spaces.service.js";
import { StoreZip } from "./store-zip.js";

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) ? result : (result as { rows: T[] }).rows) as T[];
/** A record that stands: neither a cancelling record nor cancelled (ADR-114). */
const LIVE = sql`e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_entry_id = e.id)`;

/** The words for each kind of record, as the app says them. */
export const KIND_WORDS: Record<BookEntryKind, string> = {
  in: "Money in",
  out: "Money out",
  lend: "I lent",
  borrow: "I borrowed",
  repay_in: "Paid back to me",
  repay_out: "I paid back",
};
const STATE_WORDS = { live: "Stands", corrected: "Corrected (replaced)", removed: "Removed", moved: "Moved to another book" } as const;

/** Minor units as a plain decimal, "2500000" NGN → "25000.00": what a spreadsheet reads as a number. */
export function minorToDecimal(minor: bigint | string, currency: string) {
  const value = BigInt(minor);
  const digits = currencyDigits(currency);
  const negative = value < 0n;
  const text = (negative ? -value : value).toString().padStart(digits + 1, "0");
  const whole = digits ? text.slice(0, -digits) : text;
  return `${negative ? "-" : ""}${whole}${digits ? `.${text.slice(-digits)}` : ""}`;
}

/**
 * One CSV cell: quoted when needed, and text that a spreadsheet would run as a formula starts with a quote mark
 * (=, +, -, @, tab, return), so a note like "=HYPERLINK(…)" stays text.
 */
export function csvCell(value: string | number | null | undefined, { number = false } = {}) {
  let text = value === null || value === undefined ? "" : String(value);
  if (!number && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

type RecordRow = {
  id: string;
  kind: BookEntryKind;
  amount: string;
  currency: string;
  occurred_at: Date | string;
  day: string;
  time: string;
  due_on: string | null;
  note: string | null;
  reference: string | null;
  category: string | null;
  person: string | null;
  added_by: string | null;
  state: keyof typeof STATE_WORDS;
  receipts: string;
};

/**
 * My Books reports and downloads (ADR-123): totals for a period, what is owed (overdue first), records as CSV, a
 * printable statement, and the receipts as a ZIP of the originals. Worked out from records each time, never stored.
 */
@Injectable()
export class BookReportsService {
  private readonly logger = new Logger(BookReportsService.name);

  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(EvidenceService) private readonly evidence: EvidenceService,
    @Inject(SpacesService) private readonly spaces: SpacesService,
  ) {}

  period(space: SpaceContext, raw: unknown): BookPeriod {
    if (space.kind !== "book") throw spaceNotFound();
    return bookPeriodSchema.parse(raw ?? {});
  }

  /** Records in the period, in the book's own days, both ends included. */
  private within(space: SpaceContext, period: BookPeriod): SQL {
    const from = period.from ? sql`AND e.occurred_at >= ((${period.from}::date)::timestamp AT TIME ZONE ${space.timeZone})` : sql``;
    const to = period.to ? sql`AND e.occurred_at < ((${period.to}::date + 1)::timestamp AT TIME ZONE ${space.timeZone})` : sql``;
    return sql`${from} ${to}`;
  }

  async report(space: SpaceContext, raw: unknown): Promise<BookReport> {
    const period = this.period(space, raw);
    const within = this.within(space, period);
    const today = dayIn(space.timeZone);
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const kinds = rowsOf<{ kind: BookEntryKind; total: string; n: string }>(
        await tx.execute(sql`SELECT e.kind, sum(e.amount_minor)::text AS total, count(*)::text AS n FROM book_entries e WHERE e.space_id = ${space.spaceId} AND ${LIVE} ${within} GROUP BY e.kind`),
      );
      const of = (kind: BookEntryKind) => BigInt(kinds.find((row) => row.kind === kind)?.total ?? "0");
      const moneyIn = of("in");
      const moneyOut = of("out");

      const categories = rowsOf<{ category_id: string | null; name: string | null; money_in: string; money_out: string; n: string }>(
        await tx.execute(sql`
          SELECT e.category_id, c.name,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'in'), 0)::text AS money_in,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'out'), 0)::text AS money_out,
            count(*)::text AS n
          FROM book_entries e LEFT JOIN book_categories c ON c.id = e.category_id
          WHERE e.space_id = ${space.spaceId} AND e.kind IN ('in', 'out') AND ${LIVE} ${within}
          GROUP BY e.category_id, c.name`),
      );
      const months = rowsOf<{ month: string; money_in: string; money_out: string }>(
        await tx.execute(sql`
          SELECT to_char(e.occurred_at AT TIME ZONE ${space.timeZone}, 'YYYY-MM') AS month,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'in'), 0)::text AS money_in,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'out'), 0)::text AS money_out
          FROM book_entries e
          WHERE e.space_id = ${space.spaceId} AND e.kind IN ('in', 'out') AND ${LIVE} ${within}
          GROUP BY 1 ORDER BY 1`),
      );
      // People: money in and out in the period; what is owed, now.
      const people = rowsOf<{ person_id: string; name: string; money_in: string; money_out: string; lent: string; repaid_in: string; borrowed: string; repaid_out: string }>(
        await tx.execute(sql`
          SELECT p.id AS person_id, p.name,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'in' ${within}), 0)::text AS money_in,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'out' ${within}), 0)::text AS money_out,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'lend'), 0)::text AS lent,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'repay_in'), 0)::text AS repaid_in,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'borrow'), 0)::text AS borrowed,
            coalesce(sum(e.amount_minor) FILTER (WHERE e.kind = 'repay_out'), 0)::text AS repaid_out
          FROM book_entries e JOIN book_people p ON p.id = e.person_id
          WHERE e.space_id = ${space.spaceId} AND ${LIVE}
          GROUP BY p.id, p.name`),
      );
      const owedNow = rowsOf<{ kind: BookEntryKind; total: string }>(
        await tx.execute(sql`SELECT e.kind, sum(e.amount_minor)::text AS total FROM book_entries e WHERE e.space_id = ${space.spaceId} AND e.kind IN ('lend', 'borrow', 'repay_in', 'repay_out') AND ${LIVE} GROUP BY e.kind`),
      );
      const now = (kind: BookEntryKind) => BigInt(owedNow.find((row) => row.kind === kind)?.total ?? "0");
      // Past its due date and not fully paid back: what is left on each lend or borrow.
      const overdue = rowsOf<{ kind: "lend" | "borrow"; total: string }>(
        await tx.execute(sql`
          SELECT e.kind, coalesce(sum(greatest(e.amount_minor - coalesce((SELECT sum(b.amount_minor) FROM book_entries b WHERE b.settles_entry_id = e.id AND b.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM book_entries rb WHERE rb.reverses_entry_id = b.id)), 0), 0)), 0)::text AS total
          FROM book_entries e
          WHERE e.space_id = ${space.spaceId} AND e.kind IN ('lend', 'borrow') AND e.due_on < ${today}::date AND ${LIVE}
          GROUP BY e.kind`),
      );
      const late = (kind: "lend" | "borrow") => overdue.find((row) => row.kind === kind)?.total ?? "0";
      const confirmations = rowsOf<{ waiting: string; answered: string }>(
        await tx.execute(sql`
          SELECT count(*) FILTER (WHERE q.status = 'pending' AND q.expires_at > now())::text AS waiting,
                 count(*) FILTER (WHERE q.status = 'answered')::text AS answered
          FROM confirmation_requests q
          WHERE q.space_id = ${space.spaceId}
          ${period.from ? sql`AND q.created_at >= ((${period.from}::date)::timestamp AT TIME ZONE ${space.timeZone})` : sql``}
          ${period.to ? sql`AND q.created_at < ((${period.to}::date + 1)::timestamp AT TIME ZONE ${space.timeZone})` : sql``}`),
      )[0];
      const receipts = rowsOf<{ files: string; bytes: string }>(
        await tx.execute(sql`
          SELECT count(*)::text AS files, coalesce(sum(f.bytes), 0)::text AS bytes FROM evidence_files f
          WHERE f.deleted_at IS NULL AND f.id IN (
            SELECT l.evidence_id FROM evidence_links l JOIN book_entries e ON e.id = l.entity_id AND e.space_id = l.space_id
            WHERE l.space_id = ${space.spaceId} AND l.entity_type = 'book_entry' AND e.reverses_entry_id IS NULL ${within})`),
      )[0];
      const files = Number(receipts?.files ?? 0);
      const bytes = Number(receipts?.bytes ?? 0);
      const positive = (value: bigint) => (value > 0n ? value : 0n).toString();

      return {
        period: { from: period.from ?? null, to: period.to ?? null },
        currency: space.currency,
        totals: {
          moneyIn: moneyIn.toString(),
          moneyOut: moneyOut.toString(),
          difference: (moneyIn - moneyOut).toString(),
          lent: of("lend").toString(),
          borrowed: of("borrow").toString(),
          paidBackToYou: of("repay_in").toString(),
          youPaidBack: of("repay_out").toString(),
          records: kinds.reduce((sum, row) => sum + Number(row.n), 0),
        },
        owed: { owedToYou: positive(now("lend") - now("repay_in")), youOwe: positive(now("borrow") - now("repay_out")), overdueToYou: late("lend"), overdueYouOwe: late("borrow") },
        // Most spent first; a category with only money in after.
        byCategory: categories
          .map((row) => ({ categoryId: row.category_id, name: row.name, moneyIn: row.money_in, moneyOut: row.money_out, records: Number(row.n) }))
          .sort((a, b) => (BigInt(b.moneyOut) === BigInt(a.moneyOut) ? Number(BigInt(b.moneyIn) - BigInt(a.moneyIn)) : BigInt(b.moneyOut) > BigInt(a.moneyOut) ? 1 : -1)),
        byMonth: months.map((row) => ({ month: row.month, moneyIn: row.money_in, moneyOut: row.money_out })),
        byPerson: people
          .map((row) => ({
            personId: row.person_id,
            name: row.name,
            moneyIn: row.money_in,
            moneyOut: row.money_out,
            owedToYou: positive(BigInt(row.lent) - BigInt(row.repaid_in)),
            youOwe: positive(BigInt(row.borrowed) - BigInt(row.repaid_out)),
          }))
          .filter((row) => [row.moneyIn, row.moneyOut, row.owedToYou, row.youOwe].some((value) => value !== "0"))
          .sort((a, b) => a.name.localeCompare(b.name)),
        confirmations: { waiting: Number(confirmations?.waiting ?? 0), answered: Number(confirmations?.answered ?? 0) },
        receipts: { files, bytes, fitsOneDownload: files <= BOOK_RECEIPTS_ZIP_MAX_FILES && bytes <= BOOK_RECEIPTS_ZIP_MAX_BYTES },
      };
    });
  }

  /** Records in the period, oldest first, with their names and what became of them. */
  private async records(tx: DbExecutor, space: SpaceContext, period: BookPeriod, { liveOnly, limit }: { liveOnly: boolean; limit: number }) {
    return rowsOf<RecordRow>(
      await tx.execute(sql`
        SELECT e.id, e.kind, e.amount_minor::text AS amount, e.currency, e.occurred_at,
          to_char(e.occurred_at AT TIME ZONE ${space.timeZone}, 'YYYY-MM-DD') AS day,
          to_char(e.occurred_at AT TIME ZONE ${space.timeZone}, 'HH24:MI') AS time,
          e.due_on::text AS due_on, e.note, e.reference, c.name AS category, p.name AS person, u.display_name AS added_by,
          CASE WHEN x.id IS NULL THEN 'live' WHEN x.moved_to_space_id IS NOT NULL THEN 'moved'
               WHEN EXISTS (SELECT 1 FROM book_entries n WHERE n.replaces_entry_id = e.id) THEN 'corrected' ELSE 'removed' END AS state,
          (SELECT count(*) FROM evidence_links l WHERE l.space_id = e.space_id AND l.entity_type = 'book_entry' AND l.entity_id = e.id)::text AS receipts
        FROM book_entries e
        LEFT JOIN book_entries x ON x.reverses_entry_id = e.id
        LEFT JOIN book_categories c ON c.id = e.category_id
        LEFT JOIN book_people p ON p.id = e.person_id
        LEFT JOIN users u ON u.id = e.created_by_user_id
        WHERE e.space_id = ${space.spaceId} AND e.reverses_entry_id IS NULL ${liveOnly ? sql`AND x.id IS NULL` : sql``} ${this.within(space, period)}
        ORDER BY e.occurred_at, e.created_at, e.id
        LIMIT ${limit}`),
    );
  }

  /**
   * Every record in the period as CSV, removed and corrected ones too, marked, so the file matches the book's history.
   * Amounts are plain numbers; a BOM makes Excel read the names correctly.
   */
  async csv(space: SpaceContext, raw: unknown) {
    const period = this.period(space, raw);
    const rows = await this.spaceDb.run(space.spaceId, (tx) => this.records(tx, space, period, { liveOnly: false, limit: 100_000 }));
    const header = ["Date", "Time", "Type", "Amount", "Currency", "Category", "Person", "Reference", "Note", "Due date", "Status", "Receipts", "Added by", "Record ID"];
    const lines = [header.join(",")];
    for (const row of rows) {
      lines.push(
        [
          csvCell(row.day),
          csvCell(row.time),
          csvCell(KIND_WORDS[row.kind]),
          csvCell(minorToDecimal(row.amount, row.currency), { number: true }),
          csvCell(row.currency),
          csvCell(row.category),
          csvCell(row.person),
          csvCell(row.reference),
          csvCell(row.note),
          csvCell(row.due_on),
          csvCell(STATE_WORDS[row.state]),
          csvCell(row.receipts, { number: true }),
          csvCell(row.added_by),
          csvCell(row.id),
        ].join(","),
      );
    }
    await this.spaces.record(space, space.spaceId, "book.exported", "space", space.spaceId, { what: "csv", ...period, records: rows.length });
    return { name: this.fileName(space, period, "csv"), body: `\uFEFF${lines.join("\r\n")}\r\n` };
  }

  /**
   * A statement to print or save as PDF: records that stand, oldest first, with money received and paid out and a
   * running balance from the start of the period. Lending and paying back count as money moving, so the balance is
   * the cash the book says you should hold.
   */
  async statement(space: SpaceContext, raw: unknown): Promise<BookStatement> {
    const period = this.period(space, raw);
    const result = await this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await this.records(tx, space, period, { liveOnly: true, limit: BOOK_STATEMENT_MAX_RECORDS + 1 });
      if (rows.length > BOOK_STATEMENT_MAX_RECORDS) {
        throw new ApiError("TOO_MANY_RECORDS", `This period has more than ${BOOK_STATEMENT_MAX_RECORDS} records. Choose a shorter period.`, 413);
      }
      const [opening] = period.from
        ? rowsOf<{ total: string }>(
            await tx.execute(sql`
              SELECT coalesce(sum(CASE WHEN e.kind IN ('in', 'borrow', 'repay_in') THEN e.amount_minor ELSE -e.amount_minor END), 0)::text AS total
              FROM book_entries e WHERE e.space_id = ${space.spaceId} AND ${LIVE}
              AND e.occurred_at < ((${period.from}::date)::timestamp AT TIME ZONE ${space.timeZone})`),
          )
        : [{ total: "0" }];
      const [owner] = rowsOf<{ name: string }>(await tx.execute(sql`SELECT display_name AS name FROM users WHERE id = ${space.userId}`));
      return { rows, opening: BigInt(opening?.total ?? "0"), owner: owner?.name ?? null };
    });
    let balance = result.opening;
    let received = 0n;
    let paidOut = 0n;
    const lines = result.rows.map((row) => {
      const amount = BigInt(row.amount);
      const incoming = row.kind === "in" || row.kind === "borrow" || row.kind === "repay_in";
      balance += incoming ? amount : -amount;
      if (incoming) received += amount;
      else paidOut += amount;
      return {
        id: row.id,
        day: row.day,
        type: row.kind as BookEntryKind,
        person: row.person,
        category: row.category,
        reference: row.reference,
        note: row.note,
        received: incoming ? row.amount : null,
        paidOut: incoming ? null : row.amount,
        balance: balance.toString(),
        receipts: Number(row.receipts),
      };
    });
    await this.spaces.record(space, space.spaceId, "book.exported", "space", space.spaceId, { what: "statement", ...period, records: lines.length });
    return {
      book: { name: space.name, currency: space.currency, owner: result.owner },
      period: { from: period.from ?? null, to: period.to ?? null },
      madeOn: dayIn(space.timeZone),
      opening: result.opening.toString(),
      received: received.toString(),
      paidOut: paidOut.toString(),
      closing: balance.toString(),
      lines,
    };
  }

  /**
   * The receipts of records in the period, each original once and byte for byte, with receipts.csv saying which
   * record each file belongs to. Written as it goes, so a large ZIP never sits whole in memory.
   */
  async receiptsZip(space: SpaceContext, raw: unknown, write: (chunk: Buffer) => void, start: (name: string) => void) {
    const period = this.period(space, raw);
    const files = await this.spaceDb.run(space.spaceId, async (tx) =>
      rowsOf<{ evidence_id: string; bytes: number; content_type: string; original_name: string | null; sha256: string; entry_id: string; kind: BookEntryKind; amount: string; currency: string; day: string; person: string | null; reference: string | null }>(
        await tx.execute(sql`
          SELECT DISTINCT ON (f.id) f.id AS evidence_id, f.bytes, f.content_type, f.original_name, f.sha256,
            e.id AS entry_id, e.kind, e.amount_minor::text AS amount, e.currency,
            to_char(e.occurred_at AT TIME ZONE ${space.timeZone}, 'YYYY-MM-DD') AS day, p.name AS person, e.reference
          FROM evidence_links l
          JOIN evidence_files f ON f.id = l.evidence_id AND f.deleted_at IS NULL
          JOIN book_entries e ON e.id = l.entity_id AND e.space_id = l.space_id
          LEFT JOIN book_people p ON p.id = e.person_id
          WHERE l.space_id = ${space.spaceId} AND l.entity_type = 'book_entry' AND e.reverses_entry_id IS NULL ${this.within(space, period)}
          ORDER BY f.id, e.occurred_at, e.id`),
      ),
    );
    files.sort((a, b) => a.day.localeCompare(b.day) || a.entry_id.localeCompare(b.entry_id));
    if (files.length === 0) throw new ApiError("NOTHING_TO_DOWNLOAD", "There are no receipts on records in this period.", 404);
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    if (files.length > BOOK_RECEIPTS_ZIP_MAX_FILES || total > BOOK_RECEIPTS_ZIP_MAX_BYTES) {
      throw new ApiError("TOO_MANY_RECEIPTS", "This period has too many receipts for one download. Choose a shorter period.", 413);
    }
    // Checked before anything is sent: every file can be read, or nothing is.
    start(this.fileName(space, period, "zip"));
    const zip = new StoreZip(write);
    const used = new Set<string>();
    const index = [["File", "Record date", "Type", "Amount", "Currency", "Person", "Reference", "Record ID", "Original name", "SHA-256"].join(",")];
    for (const file of files) {
      const { bytes } = await this.evidence.file(space, file.evidence_id);
      const extension = extensionOf(file.content_type, file.original_name);
      let name = `${file.day} ${KIND_WORDS[file.kind]} ${minorToDecimal(file.amount, file.currency)}${extension}`.replace(/[\\/:*?"<>|]/g, "-");
      for (let n = 2; used.has(name); n += 1) name = `${file.day} ${KIND_WORDS[file.kind]} ${minorToDecimal(file.amount, file.currency)} (${n})${extension}`.replace(/[\\/:*?"<>|]/g, "-");
      used.add(name);
      zip.add(name, bytes);
      index.push(
        [csvCell(name), csvCell(file.day), csvCell(KIND_WORDS[file.kind]), csvCell(minorToDecimal(file.amount, file.currency), { number: true }), csvCell(file.currency), csvCell(file.person), csvCell(file.reference), csvCell(file.entry_id), csvCell(file.original_name), csvCell(file.sha256)].join(","),
      );
    }
    zip.add("receipts.csv", Buffer.from(`\uFEFF${index.join("\r\n")}\r\n`, "utf8"));
    zip.finish();
    await this.spaces.record(space, space.spaceId, "book.exported", "space", space.spaceId, { what: "receipts", ...period, files: files.length }).catch((error: unknown) => this.logger.warn(`Receipts download not audited: ${String(error)}`));
  }

  private fileName(space: SpaceContext, period: BookPeriod, extension: string) {
    const name = space.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "book";
    const span = period.from || period.to ? `${period.from ?? "start"}-to-${period.to ?? dayIn(space.timeZone)}` : `to-${dayIn(space.timeZone)}`;
    return `${name}-${span}.${extension}`;
  }
}

function extensionOf(contentType: string, originalName: string | null) {
  const known: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/heic": ".heic", "application/pdf": ".pdf" };
  if (known[contentType]) return known[contentType];
  const fromName = originalName?.match(/\.[a-z0-9]{1,5}$/i)?.[0];
  return fromName ? fromName.toLowerCase() : "";
}
