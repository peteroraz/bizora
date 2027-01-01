import { api } from "../api";
import type { ReceiptReading } from "@bizora/contracts";
import type { SendRecord } from "./books-outbox";
import type { ReceiptIo } from "./books-receipts";

/**
 * Sends one waiting record to its book (ADR-115), or a contribution or a hand-over to its group (ADR-136, ADR-141). A
 * network failure throws, so the record keeps waiting.
 */
export const sendToBook: SendRecord = async (spaceId, payload, target) => {
  const path = target === "group" ? `/api/v1/groups/${spaceId}/collections` : target === "handover" ? `/api/v1/groups/${spaceId}/handovers` : `/api/v1/books/${spaceId}/entries`;
  const response = await api(path, { method: "POST", body: JSON.stringify(payload) }, { background: true });
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return { status: response.status, ...(body?.error ? { error: { code: body.error.code ?? `HTTP_${response.status}`, message: body.error.message ?? "" } } : {}) };
};

type ApiError = { error?: { code?: string; message?: string } } | null;
const errorOf = (status: number, body: ApiError) => (body?.error ? { error: { code: body.error.code ?? `HTTP_${status}`, message: body.error.message ?? "" } } : {});

/** Uploads and reads receipts kept on the phone (ADR-128). A network failure throws, so the receipt keeps waiting. */
export const receiptIo: ReceiptIo = {
  upload: async (spaceId, file, name) => {
    const response = await api(
      `/api/v1/spaces/${spaceId}/evidence`,
      { method: "POST", body: file, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name.slice(0, 200)) } },
      { background: true, waitMs: 60_000 },
    );
    const body = (await response.json().catch(() => null)) as ({ data?: { evidence?: { id: string }; usedOn?: number } } & ApiError) | null;
    return { status: response.status, ...(body?.data?.evidence ? { evidenceId: body.data.evidence.id, usedOn: body.data.usedOn ?? 0 } : {}), ...errorOf(response.status, body) };
  },
  read: async (spaceId, evidenceId) => {
    const response = await api(`/api/v1/spaces/${spaceId}/evidence/${evidenceId}/read`, { method: "POST" }, { background: true, waitMs: 45_000 });
    const body = (await response.json().catch(() => null)) as ({ data?: { reading?: { id: string; fields: ReceiptReading } } } & ApiError) | null;
    return { status: response.status, ...(body?.data?.reading ? { reading: body.data.reading } : {}), ...errorOf(response.status, body) };
  },
};
