import { Injectable } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { DbExecutor } from "../../db/database.js";
import { coopAccounts, coopJournalEntries, coopJournalLines } from "../../db/schema.js";
import { rowsOf } from "../pricing/rows.js";

/** Where a group's money is held: its bank account, the treasurer's cash, or a collector (an officer) holding it. */
export type Place = { kind: "bank" } | { kind: "treasurer" } | { kind: "collector"; officerId: string };

/** The group's accounts (ADR-135). Places are assets; what is owed to members is a liability; fees and penalties are income. */
export type AccountKey = Place | { kind: "member"; memberId: string } | { kind: "pot_payable" } | { kind: "fees" } | { kind: "penalties" };

export type SourceType = "collection" | "handover" | "payout" | "withdrawal" | "charge";
type Line = { account: AccountKey; amountMinor: bigint };
type Posting = { spaceId: string; sourceType: SourceType; sourceId: string; postedOn: string; memo?: string | null; userId: string; lines: Line[] };

const DEFINITIONS: Record<AccountKey["kind"], { type: "asset" | "liability" | "income" }> = {
  bank: { type: "asset" },
  treasurer: { type: "asset" },
  collector: { type: "asset" },
  member: { type: "liability" },
  pot_payable: { type: "liability" },
  fees: { type: "income" },
  penalties: { type: "income" },
};

function codeOf(key: AccountKey) {
  if (key.kind === "collector") return `collector:${key.officerId}`;
  if (key.kind === "member") return `member:${key.memberId}`;
  if (key.kind === "treasurer") return "treasurer_cash";
  return key.kind;
}

const positive = (amount: bigint, what: string) => {
  if (amount <= 0n) throw new ApiError("VALIDATION_FAILED", `${what} must be more than 0.`, 400);
  return amount;
};

/**
 * A group's ledger (ADR-135, CO4): double entry, in the group's own tables. Every posting rule is here, one function per
 * event, so the money always adds up the same way. Each runs inside the caller's save, in the group's space, so the
 * entry stands or falls with the record it posts. The database refuses an entry that doesn't balance, a line outside
 * the group, and any change afterwards.
 *
 * | Event | Debit | Credit |
 * |---|---|---|
 * | Verified collection | Where it is held | Member's savings (savings group) or the pot (rotating); what paid a penalty, the group's penalties |
 * | Confirmed hand-over | Treasurer or bank | The collector, or the treasurer's cash (ADR-141) |
 * | Paid payout | The pot | Treasurer or bank |
 * | Settled withdrawal | Member's savings | Treasurer or bank |
 * | Fee or penalty charged | Member's savings | Fees or penalties |
 */
@Injectable()
export class CoopLedgerService {
  /**
   * A verified contribution: the money is now held at `holder`, and owed to the member (savings) or to the pot
   * (rotating). The part that paid a penalty (ADR-137) is the group's penalty income instead.
   */
  verifiedCollection(tx: DbExecutor, input: { spaceId: string; collectionId: string; memberId: string; groupKind: "rotating" | "savings"; holder: Place; amountMinor: bigint; penaltyMinor?: bigint; on: string; userId: string; memo?: string }) {
    const amount = positive(input.amountMinor, "A collection");
    const penalty = input.penaltyMinor ?? 0n;
    if (penalty < 0n || penalty > amount) throw new Error("A collection's penalty part must be between 0 and the collection.");
    const owed: Line[] = [];
    if (amount - penalty > 0n) owed.push({ account: input.groupKind === "savings" ? { kind: "member", memberId: input.memberId } : { kind: "pot_payable" }, amountMinor: -(amount - penalty) });
    if (penalty > 0n) owed.push({ account: { kind: "penalties" }, amountMinor: -penalty });
    return this.post(tx, {
      spaceId: input.spaceId,
      sourceType: "collection",
      sourceId: input.collectionId,
      postedOn: input.on,
      memo: input.memo,
      userId: input.userId,
      lines: [{ account: input.holder, amountMinor: amount }, ...owed],
    });
  }

  /**
   * Money moved between the group's places, confirmed by someone else (ADR-141): a collector handed it to the
   * treasurer or paid it into the bank, or the treasurer paid their cash into the bank.
   */
  confirmedHandover(tx: DbExecutor, input: { spaceId: string; handoverId: string; from: Place; to: Place; amountMinor: bigint; on: string; userId: string; memo?: string }) {
    const amount = positive(input.amountMinor, "A hand-over");
    if (input.to.kind === "collector") throw new ApiError("VALIDATION_FAILED", "A hand-over goes to the treasurer or the bank.", 400);
    if (input.from.kind === "bank" || input.from.kind === input.to.kind) throw new ApiError("VALIDATION_FAILED", "A hand-over comes from a collector or the treasurer, and goes somewhere else.", 400);
    return this.post(tx, {
      spaceId: input.spaceId,
      sourceType: "handover",
      sourceId: input.handoverId,
      postedOn: input.on,
      memo: input.memo,
      userId: input.userId,
      lines: [
        { account: input.to, amountMinor: amount },
        { account: input.from, amountMinor: -amount },
      ],
    });
  }

  /** A rotating group's pot paid to the member whose turn it is. */
  paidPayout(tx: DbExecutor, input: { spaceId: string; payoutId: string; from: Place; amountMinor: bigint; on: string; userId: string; memo?: string }) {
    const amount = positive(input.amountMinor, "A payout");
    return this.post(tx, {
      spaceId: input.spaceId,
      sourceType: "payout",
      sourceId: input.payoutId,
      postedOn: input.on,
      memo: input.memo,
      userId: input.userId,
      lines: [
        { account: { kind: "pot_payable" }, amountMinor: amount },
        { account: input.from, amountMinor: -amount },
      ],
    });
  }

  /** A savings member's withdrawal, paid and settled. */
  settledWithdrawal(tx: DbExecutor, input: { spaceId: string; withdrawalId: string; memberId: string; from: Place; amountMinor: bigint; on: string; userId: string; memo?: string }) {
    const amount = positive(input.amountMinor, "A withdrawal");
    return this.post(tx, {
      spaceId: input.spaceId,
      sourceType: "withdrawal",
      sourceId: input.withdrawalId,
      postedOn: input.on,
      memo: input.memo,
      userId: input.userId,
      lines: [
        { account: { kind: "member", memberId: input.memberId }, amountMinor: amount },
        { account: input.from, amountMinor: -amount },
      ],
    });
  }

  /** A fee or penalty charged to a member: taken from their savings into the group's income. Never added by itself. */
  charged(tx: DbExecutor, input: { spaceId: string; chargeId: string; memberId: string; kind: "fee" | "penalty"; amountMinor: bigint; on: string; userId: string; memo?: string }) {
    const amount = positive(input.amountMinor, input.kind === "fee" ? "A fee" : "A penalty");
    return this.post(tx, {
      spaceId: input.spaceId,
      sourceType: "charge",
      sourceId: input.chargeId,
      postedOn: input.on,
      memo: input.memo,
      userId: input.userId,
      lines: [
        { account: { kind: "member", memberId: input.memberId }, amountMinor: amount },
        { account: { kind: input.kind === "fee" ? "fees" : "penalties" }, amountMinor: -amount },
      ],
    });
  }

  /** Undoes a record's entry with its mirror image; the original stays. Once only. */
  async reverse(tx: DbExecutor, input: { spaceId: string; sourceType: SourceType; sourceId: string; on: string; userId: string; memo?: string }) {
    const [original] = await tx
      .select()
      .from(coopJournalEntries)
      .where(and(eq(coopJournalEntries.spaceId, input.spaceId), eq(coopJournalEntries.sourceType, input.sourceType), eq(coopJournalEntries.sourceId, input.sourceId), isNull(coopJournalEntries.reversesEntryId)))
      .limit(1);
    if (!original) throw new ApiError("NOT_FOUND", "That record was never posted.", 404);
    const [already] = await tx.select({ id: coopJournalEntries.id }).from(coopJournalEntries).where(eq(coopJournalEntries.reversesEntryId, original.id)).limit(1);
    if (already) return { entryId: already.id, replayed: true };
    const lines = await tx.select({ accountId: coopJournalLines.accountId, amountMinor: coopJournalLines.amountMinor }).from(coopJournalLines).where(eq(coopJournalLines.entryId, original.id));
    const id = newId();
    await tx.insert(coopJournalEntries).values({ id, spaceId: input.spaceId, postedOn: input.on, sourceType: original.sourceType, sourceId: original.sourceId, memo: input.memo ?? null, reversesEntryId: original.id, createdByUserId: input.userId });
    await tx.insert(coopJournalLines).values(lines.map((line) => ({ id: newId(), entryId: id, spaceId: input.spaceId, accountId: line.accountId, amountMinor: -line.amountMinor })));
    return { entryId: id, replayed: false };
  }

  /**
   * What the group holds and owes, worked out from the lines: each place's money, each member's savings, the pot, and
   * income. Shown as positive amounts the way people read them (money held, money owed to members).
   */
  async balances(tx: DbExecutor, spaceId: string) {
    const rows = rowsOf<{ code: string; type: string; officer_id: string | null; member_id: string | null; total: string }>(
      await tx.execute(sql`
        SELECT a.code, a.type, a.officer_id, a.member_id, coalesce(sum(l.amount_minor), 0)::text AS total
        FROM coop_accounts a LEFT JOIN coop_journal_lines l ON l.account_id = a.id
        WHERE a.space_id = ${spaceId}::uuid GROUP BY a.id ORDER BY a.code`),
    );
    const held = (row: { type: string; total: string }) => (row.type === "asset" || row.type === "expense" ? BigInt(row.total) : -BigInt(row.total));
    const of = (code: string) => rows.filter((row) => row.code === code).reduce((sum, row) => sum + held(row), 0n);
    const places = { bank: of("bank"), treasurer: of("treasurer_cash"), collectors: rows.filter((row) => row.code.startsWith("collector:")).map((row) => ({ officerId: row.officer_id!, heldMinor: held(row) })) };
    const members = rows.filter((row) => row.code.startsWith("member:")).map((row) => ({ memberId: row.member_id!, savedMinor: held(row) }));
    const heldTotal = places.bank + places.treasurer + places.collectors.reduce((sum, item) => sum + item.heldMinor, 0n);
    const owed = members.reduce((sum, item) => sum + item.savedMinor, 0n) + of("pot_payable");
    const income = of("fees") + of("penalties");
    return { places, members, potMinor: of("pot_payable"), feesMinor: of("fees"), penaltiesMinor: of("penalties"), heldMinor: heldTotal, owedMinor: owed, incomeMinor: income };
  }

  /** Posts an entry once per record: the same record again returns the first entry. */
  private async post(tx: DbExecutor, posting: Posting) {
    if (posting.lines.reduce((sum, line) => sum + line.amountMinor, 0n) !== 0n) throw new Error("An unbalanced group entry was about to be posted.");
    const [existing] = await tx
      .select({ id: coopJournalEntries.id })
      .from(coopJournalEntries)
      .where(and(eq(coopJournalEntries.spaceId, posting.spaceId), eq(coopJournalEntries.sourceType, posting.sourceType), eq(coopJournalEntries.sourceId, posting.sourceId), isNull(coopJournalEntries.reversesEntryId)))
      .limit(1);
    if (existing) return { entryId: existing.id, replayed: true };
    const id = newId();
    await tx.insert(coopJournalEntries).values({ id, spaceId: posting.spaceId, postedOn: posting.postedOn, sourceType: posting.sourceType, sourceId: posting.sourceId, memo: posting.memo ?? null, createdByUserId: posting.userId });
    const lines = [];
    for (const line of posting.lines) lines.push({ id: newId(), entryId: id, spaceId: posting.spaceId, accountId: await this.account(tx, posting.spaceId, line.account), amountMinor: line.amountMinor });
    await tx.insert(coopJournalLines).values(lines);
    return { entryId: id, replayed: false };
  }

  /** The group's account for a key, made the first time it is used. */
  async account(tx: DbExecutor, spaceId: string, key: AccountKey) {
    const code = codeOf(key);
    await tx
      .insert(coopAccounts)
      .values({
        id: newId(),
        spaceId,
        code,
        type: DEFINITIONS[key.kind].type,
        officerId: key.kind === "collector" ? key.officerId : null,
        memberId: key.kind === "member" ? key.memberId : null,
      })
      .onConflictDoNothing({ target: [coopAccounts.spaceId, coopAccounts.code] });
    const [row] = await tx.select({ id: coopAccounts.id }).from(coopAccounts).where(and(eq(coopAccounts.spaceId, spaceId), eq(coopAccounts.code, code))).limit(1);
    return row!.id;
  }
}
