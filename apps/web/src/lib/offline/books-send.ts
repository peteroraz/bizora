import { api } from "../api";
import type { SendRecord } from "./books-outbox";

/** Sends one waiting record to its book (ADR-115). A network failure throws, so the record keeps waiting. */
export const sendToBook: SendRecord = async (spaceId, payload) => {
  const response = await api(`/api/v1/books/${spaceId}/entries`, { method: "POST", body: JSON.stringify(payload) }, { background: true });
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  return { status: response.status, ...(body?.error ? { error: { code: body.error.code ?? `HTTP_${response.status}`, message: body.error.message ?? "" } } : {}) };
};
