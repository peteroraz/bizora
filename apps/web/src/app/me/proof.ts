import { api } from "../../lib/api";

/** Receipts, invoices and photos of a transaction (ADR-116, ADR-118): kept unchanged, up to 10 MB. */
export const PROOF_MAX_BYTES = 10 * 1024 * 1024;
export const PROOF_ACCEPT = "image/*,application/pdf";

export type UploadedProof = { id: string; name: string; usedOn: number };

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
  return { proof: { id: payload.data.evidence.id, name, usedOn: payload.data.usedOn ?? 0 } };
}
