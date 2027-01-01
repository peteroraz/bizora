import { DOCX_TYPE, XLSX_TYPE } from "@bizora/contracts";
import { api } from "../../lib/api";

/**
 * Receipts, invoices, photos, voice notes, Word and Excel files, and CSV (ADR-116, ADR-118, ADR-140): kept unchanged,
 * up to 10 MB. File endings are listed too, for phones that don't know a voice note's or a spreadsheet's type.
 */
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;
export const PROOF_ACCEPT = ["image/*", "application/pdf", "audio/*", ".opus", ".ogg", ".m4a", ".mp3", ".aac", ".amr", ".wav", ".webm", DOCX_TYPE, ".docx", XLSX_TYPE, ".xlsx", "text/csv", ".csv"].join(",");

/** Whether a chosen file looks like one read into several records (a voice note or a document), before it is uploaded. */
export function looksLikeRecordsFile(file: Blob, name: string) {
  return file.type.startsWith("audio/") || /\.(opus|ogg|oga|m4a|mp3|aac|amr|wav|webm|docx|xlsx|csv)$/i.test(name.trim());
}

export type UploadedProof = { id: string; name: string; usedOn: number; contentType: string };

/**
 * Uploads one file to a book's private evidence. Returns the error to show when it fails: "network" when there is
 * none (uploading needs it), or the API's own message.
 */
export async function uploadProof(bookId: string, file: Blob, name: string): Promise<{ proof: UploadedProof } | { error: "tooBig" | "network" | string }> {
  if (file.size > PROOF_MAX_BYTES) return { error: "tooBig" };
  const response = await api(
    `/api/v1/spaces/${bookId}/evidence`,
    { method: "POST", body: file, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name.slice(0, 200)) } },
    { waitMs: 60_000 },
  ).catch(() => null);
  if (!response) return { error: "network" };
  const payload = await response.json().catch(() => null);
  if (!response.ok) return { error: payload?.error?.message ?? "" };
  return { proof: { id: payload.data.evidence.id, name, usedOn: payload.data.usedOn ?? 0, contentType: payload.data.evidence.contentType ?? "" } };
}
