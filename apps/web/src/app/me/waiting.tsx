"use client";

import { useEffect, useState } from "react";
import { subscribe, waiting, type WaitingRecord } from "../../lib/offline/books-outbox";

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
