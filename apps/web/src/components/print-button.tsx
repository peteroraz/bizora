"use client";

import { Printer } from "lucide-react";

/** Opens the phone's or computer's print screen, where the page can also be saved as a PDF. */
export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-fg" data-testid="print-manual">
      <Printer className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
}
