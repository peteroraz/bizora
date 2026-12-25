"use client";

import { useEffect, useState } from "react";
import { subscribe, waiting, type WaitingRecord } from "../../lib/offline/books-outbox";
import { type KeptReceipt, keptReceipts, subscribeReceipts } from "../../lib/offline/books-receipts";

/** This person's records waiting on the phone (ADR-115), for one book or all; follows changes from any tab. */
export function useWaiting(userId: string, spaceId?: string) {
  const [items, setItems] = useState<WaitingRecord[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void waiting(userId, spaceId)
        .then((found) => live && setItems(found))
        .catch(() => live && setItems([]));
    read();
    const stop = subscribe(read);
    return () => {
      live = false;
      stop();
    };
  }, [userId, spaceId]);
  return items;
}

/** This person's receipts kept on the phone (ADR-128), for one book or all; follows changes from any tab. */
export function useKeptReceipts(userId: string, spaceId?: string) {
  const [items, setItems] = useState<KeptReceipt[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void keptReceipts(userId, spaceId)
        .then((found) => live && setItems(found))
        .catch(() => live && setItems([]));
    read();
    const stop = subscribeReceipts(read);
    return () => {
      live = false;
      stop();
    };
  }, [userId, spaceId]);
  return items;
}
