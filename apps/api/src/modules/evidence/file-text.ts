import { DOCX_TYPE, XLSX_TYPE } from "@bizora/contracts";
import { ZipError, zipEntries, zipRead, type ZipEntry } from "./zip-read.js";

/**
 * The words in a Word or Excel file, or a CSV, for reading into records (ADR-140). Only text leaves this function:
 * formatting, pictures and macros are never run or passed on. Long files are cut to what a reading can use.
 */
export const FILE_TEXT_MAX_CHARS = 60_000;
const MAX_ROWS = 2_000;
const MAX_SHEETS = 10;

export class FileTextError extends Error {}

export function fileText(bytes: Buffer, contentType: string): { text: string; cut: boolean } {
  try {
    if (contentType === DOCX_TYPE) return cut(docxText(bytes));
    if (contentType === XLSX_TYPE) return cut(xlsxText(bytes));
    if (contentType === "text/csv") return cut(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    if (error instanceof ZipError || error instanceof FileTextError || error instanceof RangeError) throw new FileTextError(error.message);
    throw error;
  }
  throw new FileTextError("Not a text file");
}

function cut(text: string) {
  const clean = text.replace(/\r\n?/g, "\n").replace(/[^\S\n\t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return clean.length > FILE_TEXT_MAX_CHARS ? { text: clean.slice(0, FILE_TEXT_MAX_CHARS), cut: true } : { text: clean, cut: false };
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return XML_ENTITIES[code.toLowerCase()] ?? "";
  });
}

function entries(bytes: Buffer) {
  const list = zipEntries(bytes);
  const byName = new Map(list.map((entry) => [entry.name, entry]));
  const budget = { left: 40 * 1024 * 1024 };
  const read = (entry: ZipEntry | undefined) => (entry ? zipRead(bytes, entry, budget).toString("utf8") : null);
  return { list, byName, read };
}

/** A Word file's paragraphs, one per line; table cells separated by tabs. */
function docxText(bytes: Buffer) {
  const { byName, read } = entries(bytes);
  const xml = read(byName.get("word/document.xml"));
  if (xml === null) throw new FileTextError("No document");
  const text = xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");
  return unescapeXml(text);
}

/** An Excel file's sheets, each row on a line with cells separated by tabs. Dates in date-named columns are written out. */
function xlsxText(bytes: Buffer) {
  const { list, byName, read } = entries(bytes);
  const shared: string[] = [];
  const sharedXml = read(byName.get("xl/sharedStrings.xml"));
  if (sharedXml) {
    for (const item of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(unescapeXml([...(item[1] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1] ?? "").join("")));
    }
  }
  const sheets = list
    .filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry.name))
    .sort((a, b) => Number(a.name.match(/\d+/)?.[0]) - Number(b.name.match(/\d+/)?.[0]))
    .slice(0, MAX_SHEETS);
  if (!sheets.length) throw new FileTextError("No sheets");
  const out: string[] = [];
  let rows = 0;
  for (const [index, sheet] of sheets.entries()) {
    const xml = read(sheet) ?? "";
    const lines: string[][] = [];
    for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows >= MAX_ROWS) break;
      const cells: string[] = [];
      for (const cell of (row[1] ?? "").matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attributes = cell[1] ?? "";
        const inner = cell[2] ?? "";
        const column = columnIndex(/\br="([A-Z]+)\d+"/.exec(attributes)?.[1]);
        const type = /\bt="([^"]+)"/.exec(attributes)?.[1];
        const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let text = "";
        if (type === "s") text = shared[Number(value)] ?? "";
        else if (type === "inlineStr") text = unescapeXml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1] ?? "").join(""));
        else if (value !== undefined) text = unescapeXml(value);
        if (column !== null) cells[column] = text.replace(/[\t\n]/g, " ");
        else cells.push(text.replace(/[\t\n]/g, " "));
      }
      if (cells.some((cell) => cell && cell.trim())) {
        lines.push(Array.from(cells, (cell) => cell ?? ""));
        rows += 1;
      }
    }
    if (!lines.length) continue;
    // A number in a column headed like a date is Excel's day count: write it as YYYY-MM-DD.
    const header = lines[0]!.map((cell) => cell.toLowerCase());
    const dateColumns = header.flatMap((cell, column) => (/\b(date|day|when|dated)\b/.test(cell) ? [column] : []));
    for (const line of lines.slice(1)) {
      for (const column of dateColumns) {
        const serial = Number(line[column]);
        if (line[column] && /^\d+(\.\d+)?$/.test(line[column]!) && serial > 20_000 && serial < 80_000) line[column] = excelDay(serial);
      }
    }
    out.push(`Sheet ${index + 1}`, ...lines.map((line) => line.join("\t")), "");
  }
  return out.join("\n");
}

function columnIndex(letters: string | undefined) {
  if (!letters) return null;
  let n = 0;
  for (const letter of letters) n = n * 26 + (letter.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel's day count (from 30 Dec 1899) as YYYY-MM-DD. */
export function excelDay(serial: number) {
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}
