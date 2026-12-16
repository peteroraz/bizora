import { RECEIPT_FIELDS, parseAmount, type ReceiptField, type ReceiptReading } from "@bizora/contracts";

const CURRENCIES = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : ["NGN", "GHS", "KES", "XOF", "USD", "GBP", "EUR", "ZAR"]);

/** Control characters, zero-width marks and direction overrides: never kept from a model's answer. */
function invisible(code: number) {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0x200b && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e);
}

export function plainText(value: string, max: number) {
  // Control characters out, spaces collapsed, cut to size: model output is shown as plain text, never as markup.
  const cleaned = Array.from(value, (char) => (invisible(char.codePointAt(0) ?? 0) ? " " : char)).join("");
  return cleaned.replace(/\s+/g, " ").trim().slice(0, max);
}

function validDate(value: string, today: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (year < 2000 || value > today) return null;
  return value;
}

/**
 * Turns a receipt reader's untrusted answer into fields a person checks (ADR-109). Anything that is not a clean,
 * believable value becomes "missing": never guessed, never invented. Account numbers keep only their last 4 digits.
 */
export function cleanReceipt(raw: unknown, context: { today: string; currency: string }): ReceiptReading {
  const answer = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const reading = Object.fromEntries(RECEIPT_FIELDS.map((field) => [field, { value: null, confidence: "missing" }])) as ReceiptReading;
  const given = (field: ReceiptField) => {
    const entry = answer[field] as { value?: unknown; sure?: unknown } | undefined;
    if (!entry || typeof entry !== "object" || typeof entry.value !== "string") return null;
    const value = entry.value.trim();
    return value ? { value, sure: entry.sure === true } : null;
  };
  const set = (field: ReceiptField, value: string | null, sure: boolean) => {
    reading[field] = value ? { value, confidence: sure ? "sure" : "check" } : { value: null, confidence: "missing" };
  };

  const currency = given("currency");
  const code = currency && CURRENCIES.has(currency.value.toUpperCase()) ? currency.value.toUpperCase() : null;
  // A receipt in another currency than the book's is worth a second look.
  set("currency", code, Boolean(currency?.sure) && code === context.currency);

  const amount = given("amount");
  const minor = amount ? parseAmount(amount.value, code ?? context.currency) : null;
  set("amount", minor !== null && minor > 0n ? minor.toString() : null, Boolean(amount?.sure));

  const date = given("date");
  set("date", date ? validDate(date.value, context.today) : null, Boolean(date?.sure));

  const time = given("time");
  const clock = time ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.value) : null;
  set("time", clock ? `${clock[1]}:${clock[2]}` : null, Boolean(time?.sure));

  const direction = given("direction");
  const way = direction?.value.toLowerCase();
  set("direction", way === "in" || way === "out" ? way : null, Boolean(direction?.sure));

  const status = given("status");
  const state = status?.value.toLowerCase();
  set("status", state === "successful" || state === "pending" || state === "failed" ? state : null, Boolean(status?.sure));

  for (const field of ["senderName", "recipientName", "senderBank", "recipientBank"] as const) {
    const entry = given(field);
    set(field, entry ? plainText(entry.value, 120) || null : null, Boolean(entry?.sure));
  }
  for (const field of ["senderAccount", "recipientAccount"] as const) {
    const entry = given(field);
    const digits = entry?.value.replace(/\D/g, "") ?? "";
    set(field, digits.length >= 4 ? `••••${digits.slice(-4)}` : null, Boolean(entry?.sure));
  }

  const reference = given("reference");
  set("reference", reference ? plainText(reference.value, 80).replace(/[^A-Za-z0-9\-/_. ]/g, "").trim() || null : null, Boolean(reference?.sure));
  const narration = given("narration");
  set("narration", narration ? plainText(narration.value, 200) || null : null, Boolean(narration?.sure));
  return reading;
}
