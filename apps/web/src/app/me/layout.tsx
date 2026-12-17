import type { Metadata } from "next";
import type { ReactNode } from "react";
import { MeShell } from "./me-shell";

// A person's own books are private: never indexed.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function MeLayout({ children }: { children: ReactNode }) {
  return <MeShell>{children}</MeShell>;
}
