"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import {
  type CaptureResult,
  type CaptureTarget,
  IDEMPOTENCY_HEADER,
  IMPORT_MAX_ROWS,
  type ImportNewItem,
  type ImportRowResult,
  NEW_ITEM_CHOICES,
  STOCK_NEW_ITEM_CHOICES,
  type NewItemChoice,
  type StockNewItem,
  type StockNewItemChoice,
  capitaliseFirst,
  capitaliseWords,
  parseAmount,
  rowsFromCsv,
  typeAmount,
  typeNumber,
  uuidv7,
} from "@bizora/contracts";
import { Badge, Button, Card } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { formatCurrency } from "../i18n/format";
import { usePlace } from "../lib/access-context";
import { useState } from "react";
import { api } from "../lib/api";
import { CaptureBar } from "./capture-bar";

/**
 * The shared "check and edit before saving" screen (ADR-015). Rows come from a CSV file today; in Sprint 5b, photos
 * of handwritten books and voice notes will fill the same table as drafts. Nothing is saved until the server has
 * checked every row (a dry run), there are no errors left, and a person presses Save.
 */
/**
 * `kind` decides what a cell takes as it is edited (ADR-027): amounts in the business's currency, quantities,
 * names (first letters capitalised) or text (first letter). `sum` adds an amount column up under the table.
 */
export type ImportColumn<F extends string> = {
  field: F;
  label: string;
  wide?: boolean;
  kind?: "amount" | "quantity" | "name" | "text";
  sum?: boolean;
};

function typeCell(kind: ImportColumn<string>["kind"], text: string, currency: string) {
  if (kind === "amount") return typeAmount(text, currency);
  if (kind === "quantity") return typeNumber(text, 3);
  if (kind === "name") return capitaliseWords(text);
  if (kind === "text") return capitaliseFirst(text);
  return text;
}

type Props<F extends string> = {
  columns: ImportColumn<F>[];
  synonyms: Record<F, readonly string[]>;
  endpoint: string;
  /** Sent with every check and save, such as the sales import mode. */
  extra?: Record<string, unknown>;
  templateName: string;
  templateExample: Record<F, string>;
  onSaved?: (totals: { create: number; update: number }) => void;
  /** Lets people fill the table from photos, scans and voice notes (ADR-018). */
  capture?: CaptureTarget;
  /** Deliveries and stock lists: names not in your products are added, matched to a similar product or fixed (ADR-090). */
  stockNames?: boolean;
};

type Result = {
  committed: boolean;
  waiting?: boolean;
  results: ImportRowResult[];
  totals: { create: number; update: number; error: number };
  /** Sales import: items not in your products, and whether this person may add them (ADR-074). */
  canAddItems?: boolean;
  /** Sales: ImportNewItem. Deliveries and stock lists: StockNewItem (ADR-090). */
  newItems?: (ImportNewItem | StockNewItem)[];
};

/** What the person chose for a name that is not in their products, and the selling price for a new product. */
type StockChoice = { as: StockNewItemChoice; price: string };

export function ImportReview<F extends string>({ columns, synonyms, endpoint, extra = {}, templateName, templateExample, onSaved, capture, stockNames = false }: Props<F>) {
  const t = useTranslations("imports");
  const locale = useFormatLocale();
  const { currency } = usePlace();
  const [rows, setRows] = useState<Record<F, string>[]>([]);
  /** An amount column added up; cells that are not amounts yet count as nothing. */
  const sumOf = (field: F) => rows.reduce((total, row) => total + (parseAmount(row[field] ?? "", currency) ?? 0n), 0n);
  const [fileName, setFileName] = useState("");
  const [missing, setMissing] = useState<string[]>([]);
  const [checked, setChecked] = useState<Result | null>(null);
  const [checkedKey, setCheckedKey] = useState("");
  const [saved, setSaved] = useState<Result | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captured, setCaptured] = useState<{ rows: number; warnings: string[]; transcript: string | null } | null>(null);
  /** How to add each new item, by name. Starts at the check's suggestion; sent with every check and save. */
  const [choices, setChoices] = useState<Record<string, NewItemChoice>>({});
  const [stockChoices, setStockChoices] = useState<Record<string, StockChoice>>({});

  const blank = () => Object.fromEntries(columns.map((column) => [column.field, ""])) as Record<F, string>;
  const filled = rows.filter((row) => columns.some((column) => row[column.field].trim()));
  // Rows read by AI are marked, so the activity log shows they came from a capture a person checked.
  const sent = { ...extra, source: captured ? "capture" : "file" };
  const key = JSON.stringify([filled, sent]);
  // The new items the last check found, with the person's choice for each. Only these are added on save.
  const newItems = stockNames ? [] : ((checked?.newItems ?? []) as ImportNewItem[]).map((item) => ({ ...item, as: choices[item.name] ?? item.as }));
  const stockItems = stockNames ? ((checked?.newItems ?? []) as StockNewItem[]).map((item) => ({ ...item, choice: stockChoices[item.name] ?? { as: item.as, price: "" } })) : [];
  const sentItems = stockNames
    ? Object.entries(stockChoices).map(([name, choice]) => {
        const price = choice.as === "product" && choice.price.trim() ? parseAmount(choice.price, currency) : null;
        return { name, as: choice.as, ...(price !== null && price >= 0n ? { priceMinor: price.toString() } : {}) };
      })
    : Object.entries(choices).map(([name, as]) => ({ name, as }));
  const upToDate = checked !== null && checkedKey === key;
  const canSave = upToDate && checked.totals.error === 0 && filled.length > 0;

  async function readFile(file: File) {
    setError(null);
    setSaved(null);
    setChecked(null);
    const text = await file.text();
    const parsed = rowsFromCsv(text, synonyms);
    setFileName(file.name);
    setMissing(columns.filter((column) => parsed.columns[column.field] === undefined).map((column) => column.label));
    if (parsed.rows.length > IMPORT_MAX_ROWS) {
      setError(t("tooMany", { max: IMPORT_MAX_ROWS }));
      setRows([]);
      return;
    }
    setRows(parsed.rows);
  }

  async function send(dryRun: boolean) {
    setError(null);
    setPending(true);
    try {
      const response = await api(endpoint, {
        method: "POST",
        headers: { [IDEMPOTENCY_HEADER]: uuidv7() },
        body: JSON.stringify({ ...sent, dryRun, rows: filled, newItems: sentItems }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(payload?.error?.message ?? t("failed"));
        return;
      }
      const result = payload.data as Result;
      if (dryRun || !result.committed) {
        setChecked(result);
        setCheckedKey(key);
        // Keep choices for items still found; new ones start at the suggestion.
        if (stockNames) {
          // Every unknown name is listed, even where only a similar product can be offered.
          setStockChoices((current) => Object.fromEntries(((result.newItems ?? []) as StockNewItem[]).map((item) => [item.name, current[item.name] ?? { as: item.as, price: "" }])));
        } else {
          setChoices((current) => Object.fromEntries((result.canAddItems ? ((result.newItems ?? []) as ImportNewItem[]) : []).map((item) => [item.name, current[item.name] ?? item.as])));
        }
      }
      if (!dryRun && result.committed) {
        setSaved(result);
        setRows([]);
        setChecked(null);
        setCaptured(null);
        setChoices({});
        setStockChoices({});
        onSaved?.(result.totals);
      }
    } catch {
      setError(t("offline"));
    } finally {
      setPending(false);
    }
  }

  function addCaptured(result: CaptureResult) {
    const drafts = result.rows.map((row) => Object.fromEntries(columns.map((column) => [column.field, row[column.field] ?? ""])) as Record<F, string>);
    setSaved(null);
    setChecked(null);
    setRows((current) => [...current.filter((row) => columns.some((column) => row[column.field].trim())), ...drafts]);
    setCaptured((current) => ({
      rows: (current?.rows ?? 0) + drafts.length,
      warnings: [...(current?.warnings ?? []), ...result.warnings].slice(-10),
      transcript: result.transcript ?? current?.transcript ?? null,
    }));
  }

  function edit(index: number, field: F, value: string) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  // Results are numbered by position among the filled rows the server received.
  const resultFor = (index: number) => {
    if (!upToDate) return undefined;
    const position = filled.indexOf(rows[index] as Record<F, string>);
    return position < 0 ? undefined : checked.results.find((result) => result.row === position + 1);
  };

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(
    `${columns.map((column) => column.label).join(",")}\n${columns.map((column) => csvCell(templateExample[column.field])).join(",")}\n`,
  )}`;

  return (
    <div className="space-y-4">
      {saved ? (
        <p className="rounded-card border border-success bg-success-bg px-4 py-3 text-sm text-success" role="status">
          {saved.waiting ? t("sentForApproval", { count: saved.totals.create }) : t("saved", { create: saved.totals.create, update: saved.totals.update })}
        </p>
      ) : null}
      {capture ? <CaptureBar target={capture} onRows={addCaptured} streamRows /> : null}
      {captured ? (
        <div className="rounded-card border border-warning bg-warning-bg px-4 py-3 text-sm text-warning" role="status">
          <p className="font-medium">{t("capturedTitle", { count: captured.rows })}</p>
          <p>{t("capturedCheck")}</p>
          {captured.warnings.map((warning, index) => (
            <p key={index}>• {warning}</p>
          ))}
          {captured.transcript ? (
            <p className="mt-1">
              <span className="font-medium">{t("heard")}</span> {captured.transcript}
            </p>
          ) : null}
        </div>
      ) : null}
      <Card>
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center rounded-control bg-primary px-4 py-2 text-sm font-medium text-primary-fg">
            {t("chooseFile")}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              aria-label={t("chooseFile")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void readFile(file);
                event.target.value = "";
              }}
            />
          </label>
          <a href={template} download={templateName} className="inline-flex min-h-11 items-center text-sm text-primary">
            {t("template")}
          </a>
          <Button type="button" variant="ghost" onClick={() => setRows([...rows, blank()])}>
            {t("addRow")}
          </Button>
        </div>
        <p className="mt-2 text-sm text-muted">{fileName ? t("fileRead", { name: fileName, count: rows.length }) : t("fileHint")}</p>
        {missing.length > 0 && fileName ? <p className="mt-1 text-sm text-muted">{t("missingColumns", { columns: missing.join(", ") })}</p> : null}
      </Card>
      {rows.length > 0 ? (
        <div className="overflow-x-auto rounded-card border border-border bg-card">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="px-2 py-2 font-medium">{t("rowNumber")}</th>
                {columns.map((column) => (
                  <th key={column.field} className="px-2 py-2 font-medium">
                    {column.label}
                  </th>
                ))}
                <th className="px-2 py-2 font-medium">{t("result")}</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const result = resultFor(index);
                const bad = new Set(result?.errors?.map((item) => item.field));
                return (
                  <tr key={index} className="border-b border-border align-top" data-testid={`import-row-${index + 1}`}>
                    <td className="px-2 py-1 text-muted">{index + 1}</td>
                    {columns.map((column) => (
                      <td key={column.field} className="px-1 py-1">
                        <input
                          aria-label={t("cell", { column: column.label, row: index + 1 })}
                          aria-invalid={bad.has(column.field) || undefined}
                          className={`w-full rounded-control border bg-background px-2 py-1 ${column.wide ? "min-w-40" : "min-w-20"} ${bad.has(column.field) ? "border-danger" : "border-border"}`}
                          inputMode={column.kind === "amount" || column.kind === "quantity" ? "decimal" : undefined}
                          value={row[column.field]}
                          onChange={(event) => edit(index, column.field, typeCell(column.kind, event.target.value, currency))}
                        />
                      </td>
                    ))}
                    <td className="min-w-48 px-2 py-1">
                      {result ? (
                        <span className="space-y-1">
                          <Badge tone={result.status === "error" ? "danger" : result.status === "update" ? "info" : "success"}>{t(`status.${result.status}`)}</Badge>
                          {result.counts === false ? <Badge className="ml-1">{t("historyOnly")}</Badge> : null}
                          {result.message ? <span className="block text-xs text-muted">{result.message}</span> : null}
                          {result.errors?.map((item, i) => (
                            <span key={i} className="block text-xs text-danger">
                              {t("fieldError", { field: columns.find((column) => column.field === item.field)?.label ?? item.field, message: item.message })}
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-1 py-1">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, i) => i !== index))}>
                        {t("removeRow")}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {columns.some((column) => column.sum) ? (
              <tfoot>
                <tr className="font-medium" data-testid="import-totals">
                  <td className="px-2 py-2">{t("totalRow")}</td>
                  {columns.map((column) => (
                    <td key={column.field} className="px-2 py-2 tabular-nums">
                      {column.sum ? formatCurrency(sumOf(column.field), currency, locale) : null}
                    </td>
                  ))}
                  <td colSpan={2} />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      ) : null}
      {upToDate && newItems.length > 0 ? (
        <Card data-testid="import-new-items">
          <p className="font-medium">{t("newItemsTitle", { count: newItems.length })}</p>
          <p className="mt-1 text-sm text-muted">{checked.canAddItems ? t("newItemsHint") : t("newItemsCannotAdd")}</p>
          <ul className="mt-3 divide-y divide-border">
            {newItems.map((item) => (
              <li key={item.name} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="import-new-item">
                <div className="min-w-0">
                  <p className="font-medium">{item.name}</p>
                  <p className="text-sm text-muted">
                    {t("newItemPrice", { price: formatCurrency(BigInt(item.priceMinor), currency, locale), unit: item.unit, rows: item.rows.join(", "), count: item.rows.length })}
                  </p>
                  {item.similar ? <p className="text-sm text-warning">{t("newItemSimilar", { name: item.similar })}</p> : null}
                </div>
                {checked.canAddItems ? (
                  <label className="text-sm">
                    <span className="sr-only">{t("newItemChoiceLabel", { name: item.name })}</span>
                    <select
                      className="min-h-11 rounded-control border border-border bg-background px-3"
                      value={item.as}
                      onChange={(event) => setChoices((current) => ({ ...current, [item.name]: event.target.value as NewItemChoice }))}
                    >
                      {NEW_ITEM_CHOICES.map((choice) => (
                        <option key={choice} value={choice}>
                          {t(`newItemChoice.${choice}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {upToDate && stockItems.length > 0 ? (
        <Card data-testid="import-new-items">
          <p className="font-medium">{t("newItemsTitle", { count: stockItems.length })}</p>
          <p className="mt-1 text-sm text-muted">{checked.canAddItems ? t("stockNewHint") : t("stockNewCannotAdd")}</p>
          <ul className="mt-3 divide-y divide-border">
            {stockItems.map((item) => {
              const options = STOCK_NEW_ITEM_CHOICES.filter((choice) => (choice === "product" ? checked.canAddItems : choice === "similar" ? item.similar !== null : true));
              const choose = (next: Partial<StockChoice>) => setStockChoices((current) => ({ ...current, [item.name]: { ...item.choice, ...next } }));
              return (
                <li key={item.name} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="import-new-item">
                  <div className="min-w-0">
                    <p className="font-medium">{item.name}</p>
                    <p className="text-sm text-muted">
                      {item.quantity === "0"
                        ? t("stockNewRowsOnly", { rows: item.rows.join(", "), count: item.rows.length })
                        : t("stockNewRows", { quantity: item.quantity, unit: item.unit, rows: item.rows.join(", "), count: item.rows.length })}
                      {item.unitCostMinor ? ` · ${t("stockNewCost", { cost: formatCurrency(BigInt(item.unitCostMinor), currency, locale), unit: item.unit })}` : ""}
                    </p>
                    {item.similar ? <p className="text-sm text-warning">{t("stockNewSimilar", { name: item.similar })}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="text-sm">
                      <span className="sr-only">{t("newItemChoiceLabel", { name: item.name })}</span>
                      <select className="min-h-11 rounded-control border border-border bg-background px-3" value={item.choice.as} onChange={(event) => choose({ as: event.target.value as StockNewItemChoice })}>
                        {options.map((choice) => (
                          <option key={choice} value={choice}>
                            {choice === "similar" ? t("stockChoice.similar", { name: item.similar ?? "" }) : t(`stockChoice.${choice}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {item.choice.as === "product" ? (
                      <label className="text-sm">
                        <span className="block text-muted">{t("stockNewPrice", { unit: item.unit })}</span>
                        <input
                          className="mt-1 min-h-11 w-36 rounded-control border border-border bg-background px-3"
                          inputMode="decimal"
                          value={item.choice.price}
                          aria-label={t("stockNewPriceLabel", { name: item.name })}
                          onChange={(event) => choose({ price: typeAmount(event.target.value, currency) })}
                        />
                      </label>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
      {upToDate ? (
        <p className="text-sm" role="status">
          {checked.totals.error > 0 ? t("checkedErrors", { count: checked.totals.error }) : t("checkedOk", { create: checked.totals.create, update: checked.totals.update })}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {filled.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" disabled={pending} onClick={() => void send(true)}>
            {pending ? t("working") : t("check")}
          </Button>
          <Button type="button" disabled={pending || !canSave} onClick={() => void send(false)}>
            {t("save", { count: filled.length })}
          </Button>
        </div>
      ) : null}
      {filled.length > 0 && !canSave ? <p className="text-xs text-muted">{t("saveHint")}</p> : null}
    </div>
  );
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
