"use client";

import { useSyncExternalStore } from "react";

/**
 * A customer's order list on one storefront (ADR-079): items and quantities, kept on their own phone only
 * (browser storage, per storefront), sent to the business as one WhatsApp message. Nothing reaches Bukzora.
 */
export type ListLine = { slug: string; name: string; priceMinor: string | null; unit: string | null; quantity: number };

const MAX_LINES = 50;
const MAX_QUANTITY = 999;
const listeners = new Set<() => void>();
const cache = new Map<string, ListLine[]>();
const EMPTY: ListLine[] = [];

const key = (handle: string) => `bizora-list:${handle}`;

function read(handle: string): ListLine[] {
  const cached = cache.get(handle);
  if (cached) return cached;
  let lines: ListLine[] = [];
  try {
    const raw = window.localStorage.getItem(key(handle));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) {
      lines = parsed
        .filter((line): line is ListLine => typeof line?.slug === "string" && typeof line?.name === "string" && Number.isInteger(line?.quantity))
        .slice(0, MAX_LINES)
        .map((line) => ({ ...line, quantity: Math.min(MAX_QUANTITY, Math.max(1, line.quantity)) }));
    }
  } catch {
    // Storage can be off (private browsing) or full: the list then lasts while the page is open.
  }
  cache.set(handle, lines);
  return lines;
}

function write(handle: string, lines: ListLine[]) {
  cache.set(handle, lines);
  try {
    if (lines.length === 0) window.localStorage.removeItem(key(handle));
    else window.localStorage.setItem(key(handle), JSON.stringify(lines));
  } catch {
    // See read(): kept in memory only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOrderList(handle: string) {
  const lines = useSyncExternalStore(
    subscribe,
    () => read(handle),
    () => EMPTY,
  );
  return {
    lines,
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    has: (slug: string) => lines.some((line) => line.slug === slug),
    add: (item: Omit<ListLine, "quantity">) => {
      const current = read(handle);
      const found = current.find((line) => line.slug === item.slug);
      if (found) return write(handle, current.map((line) => (line.slug === item.slug ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + 1) } : line)));
      if (current.length >= MAX_LINES) return;
      write(handle, [...current, { ...item, quantity: 1 }]);
    },
    setQuantity: (slug: string, quantity: number) => {
      const current = read(handle);
      write(handle, quantity < 1 ? current.filter((line) => line.slug !== slug) : current.map((line) => (line.slug === slug ? { ...line, quantity: Math.min(MAX_QUANTITY, Math.floor(quantity)) } : line)));
    },
    clear: () => write(handle, []),
  };
}
