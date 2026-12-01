"use client";

/** Opens the phone's or computer's print screen (ADR-081). */
export function PrintButton({ label, color }: { label: string; color: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="inline-flex h-11 items-center rounded-control px-5 font-semibold text-white print:hidden" style={{ backgroundColor: color }}>
      {label}
    </button>
  );
}
