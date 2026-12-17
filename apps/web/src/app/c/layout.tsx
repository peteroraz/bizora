import type { Metadata } from "next";
import type { ReactNode } from "react";

// Confirmation links are private to the person they were sent to: never indexed, never followed.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ConfirmLayout({ children }: { children: ReactNode }) {
  return children;
}
