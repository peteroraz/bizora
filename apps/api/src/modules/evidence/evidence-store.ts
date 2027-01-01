import { isUtf8 } from "node:buffer";
import { DOCX_TYPE, XLSX_TYPE } from "@bizora/contracts";
import { zipNames } from "./zip-read.js";
import { GoogleAuth } from "google-auth-library";

/** Where original evidence files are kept (ADR-109). Objects are written once and never replaced. */
export type EvidenceStore = {
  readonly kind: "gcs" | "memory";
  /** Writes the object unless it already exists (same name means same bytes: the name holds the file's hash). */
  put(objectName: string, bytes: Buffer, contentType: string): Promise<void>;
  get(objectName: string): Promise<Buffer | null>;
};

export const EVIDENCE_STORE = Symbol("EVIDENCE_STORE");

function statusOf(error: unknown): number | undefined {
  const failure = error as { status?: number; code?: number | string; response?: { status?: number } };
  return failure.response?.status ?? failure.status ?? (typeof failure.code === "number" ? failure.code : undefined);
}

/**
 * The private Cloud Storage bucket, through its JSON API as the API's own service account (no keys). Uploads use
 * ifGenerationMatch=0, so an original can never be overwritten.
 */
export class GcsEvidenceStore implements EvidenceStore {
  readonly kind = "gcs" as const;
  private readonly auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/devstorage.read_write"] });

  constructor(private readonly bucket: string) {}

  async put(objectName: string, bytes: Buffer, contentType: string) {
    const client = await this.auth.getClient();
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(objectName)}`;
    try {
      await client.request({ url, method: "POST", data: bytes, headers: { "Content-Type": contentType } });
    } catch (error) {
      // 412: the object is already there, written by an earlier upload of the same file.
      if (statusOf(error) === 412) return;
      throw error;
    }
  }

  async get(objectName: string) {
    const client = await this.auth.getClient();
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(objectName)}?alt=media`;
    try {
      const response = await client.request<ArrayBuffer>({ url, method: "GET", responseType: "arraybuffer" });
      return Buffer.from(response.data);
    } catch (error) {
      if (statusOf(error) === 404) return null;
      throw error;
    }
  }
}

/** For tests and local work only (refused in production): files live as long as the process. */
export class MemoryEvidenceStore implements EvidenceStore {
  readonly kind = "memory" as const;
  private readonly objects = new Map<string, Buffer>();

  async put(objectName: string, bytes: Buffer) {
    if (!this.objects.has(objectName)) this.objects.set(objectName, Buffer.from(bytes));
  }

  async get(objectName: string) {
    const bytes = this.objects.get(objectName);
    return bytes ? Buffer.from(bytes) : null;
  }
}

/** The file's real kind, from its first bytes, whatever name or type the phone gave it. Null when not allowed. */
/**
 * What a file really is, from its bytes (ADR-109, ADR-140): photos, PDFs, voice notes, Word and Excel files, and CSV
 * (text, known by its name). Its claimed type and name are never trusted alone.
 */
export function sniffEvidenceType(bytes: Buffer, name?: string | null): string | null {
  const ascii = (from: number, to: number) => (bytes.length >= to ? bytes.toString("latin1", from, to) : "");
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (["heic", "heix", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
    // Voice notes and recordings: M4A, and the MP4 and 3GP kinds phones record in.
    if (["M4A ", "M4B ", "mp42", "mp41", "isom", "iso2", "3gp4", "3gp5", "3gp6", "3g2a", "dash"].includes(brand)) return "audio/mp4";
    return null;
  }
  // Voice notes: WhatsApp's (Ogg Opus), MP3, WAV, AAC, WebM and AMR.
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 3) === "ID3" || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2)) return "audio/mpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) return "audio/aac";
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "audio/webm";
  if (ascii(0, 5) === "#!AMR") return "audio/amr";
  // Word and Excel files are ZIPs with a known part inside.
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) {
    const names = zipNames(bytes) ?? [];
    if (names.includes("word/document.xml")) return DOCX_TYPE;
    if (names.includes("xl/workbook.xml")) return XLSX_TYPE;
    return null;
  }
  // CSV: text (valid UTF-8, no NUL bytes) with a .csv name.
  if (name && /\.csv$/i.test(name.trim()) && !bytes.includes(0) && isUtf8(bytes)) return "text/csv";
  return null;
}

/** An old Word or Excel file (.doc, .xls), which can't be read: the person is asked to save it in the newer kind. */
export const isOldOfficeFile = (bytes: Buffer) => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
