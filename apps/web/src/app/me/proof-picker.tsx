"use client";

import { BOOK_ENTRY_MAX_RECEIPTS } from "@bizora/contracts";
import { Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { PROOF_ACCEPT, type UploadedProof, uploadProof } from "./proof";

/**
 * Attach proof of a transaction: receipts, invoices or photos (ADR-118). Each file is uploaded to the book as soon as
 * it is chosen, kept unchanged, and attached when the record is saved. Uploading needs the network.
 */
export function ProofPicker({ bookId, items, already = 0, onAdd, onRemove }: { bookId: string; items: UploadedProof[]; already?: number; onAdd: (proof: UploadedProof) => void; onRemove?: (id: string) => void }) {
  const t = useTranslations("me.proof");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = BOOK_ENTRY_MAX_RECEIPTS - already - items.length;

  async function pick(files: File[]) {
    setError(null);
    setBusy(true);
    for (const file of files.slice(0, Math.max(room, 0))) {
      const result = await uploadProof(bookId, file, file.name);
      if ("error" in result) {
        setError(result.error === "tooBig" ? t("tooBig", { name: file.name }) : result.error === "network" ? t("needsNetwork") : result.error || t("failed"));
        break;
      }
      onAdd(result.proof);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2" data-testid="proof-picker">
      {items.length > 0 ? (
        <ul className="space-y-1">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 rounded-control border border-border bg-card px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Paperclip className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                <span className="truncate">{item.name}</span>
              </span>
              {onRemove ? (
                <button type="button" className="shrink-0 rounded-control p-1 text-muted hover:bg-secondary" aria-label={t("remove", { name: item.name })} onClick={() => onRemove(item.id)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {room > 0 ? (
        <label className={`relative inline-flex h-10 cursor-pointer items-center gap-2 rounded-control border border-border bg-card px-4 text-sm font-medium hover:bg-secondary ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Paperclip className="h-4 w-4" aria-hidden="true" />
          {busy ? t("uploading") : t("attach")}
          <input
            type="file"
            accept={PROOF_ACCEPT}
            multiple
            className="sr-only"
            aria-label={t("attach")}
            disabled={busy}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length) void pick(files);
            }}
          />
        </label>
      ) : (
        <p className="text-xs text-muted">{t("full", { max: BOOK_ENTRY_MAX_RECEIPTS })}</p>
      )}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
