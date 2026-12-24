/**
 * How right an AI reading was (ADR-124), comparing what was read with what the person saved on the record.
 *
 * A field counts only when the reading filled it in:
 * - **wrong**: read as "sure", but the person saved something else (or nothing). Wrong is worse than empty, so this is
 *   the measure that matters: the pilot target is 95% of receipts with no field wrong.
 * - **checked**: read as "check" ("Please check" on screen); **checkedRight** when the person kept it as read. Tracked to
 *   tune how sure the reading has to be before it stops asking.
 * Fields left empty ("missing") are neither right nor wrong.
 */
export type ReadField = { value: string | null; confidence: string };
export type Accepted = Record<string, string | null>;
export type Verdict = { fields: number; wrong: number; checked: number; checkedRight: number };

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** The day a saved time falls on, in the book's own time zone. */
function dayOf(at: string | null | undefined, timeZone: string) {
  if (!at) return null;
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
}

/** Pairs each field the reading gives with the value it became on the saved record. */
function pairs(target: string, read: Record<string, ReadField>, saved: Accepted, timeZone: string): [ReadField | undefined, string | null][] {
  const day = dayOf(saved.occurredAt, timeZone);
  if (target === "transfer_receipt") {
    const direction = read.direction;
    // The person is whoever is on the other side: who sent money in, or who money went out to.
    const way = saved.kind === "in" || saved.kind === "out" ? saved.kind : direction?.value;
    return [
      [read.amount, saved.amountMinor ?? null],
      [read.date, day],
      [direction, saved.kind ?? null],
      [way === "in" ? read.senderName : read.recipientName, saved.personName ?? null],
      [read.reference, saved.reference ?? null],
      [read.narration, saved.note ?? null],
    ];
  }
  return [
    [read.kind, saved.kind ?? null],
    [read.amount, saved.amountMinor ?? null],
    [read.date, day],
    [read.personName, saved.personName ?? null],
    [read.category, saved.categoryId ?? null],
    [read.note, saved.note ?? null],
  ];
}

export function readingVerdict(target: string, read: Record<string, ReadField>, saved: Accepted, timeZone: string): Verdict {
  const verdict: Verdict = { fields: 0, wrong: 0, checked: 0, checkedRight: 0 };
  for (const [field, value] of pairs(target, read, saved, timeZone)) {
    if (!field || field.value === null || field.value === "" || field.confidence === "missing") continue;
    verdict.fields += 1;
    const right = same(field.value, value);
    if (field.confidence === "check") {
      verdict.checked += 1;
      if (right) verdict.checkedRight += 1;
    } else if (!right) verdict.wrong += 1;
  }
  return verdict;
}
