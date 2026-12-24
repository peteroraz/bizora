"use client";

import { ScreenLock } from "./screen-lock";

/** A page opened while the sign-in is locked (ADR-125): the lock screen alone. Opening it loads the page. */
export function LockedGate({ settingsHref }: { settingsHref: string }) {
  return (
    <div className="min-h-screen bg-canvas">
      <ScreenLock gate settingsHref={settingsHref} />
    </div>
  );
}
