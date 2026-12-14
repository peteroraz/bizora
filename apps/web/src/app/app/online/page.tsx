"use client";

import { Permission } from "@bizora/contracts";
import { RequireAccess } from "../../../components/require-access";
import { OnlineScreen } from "../../../components/online/online-screen";

/** Bukzora Online for the owner (ADR-078). Its own screen, so none of it loads with Quick sale. */
export default function OnlinePage() {
  return (
    <RequireAccess anyOf={[Permission.ONLINE_MANAGE]}>
      <OnlineScreen />
    </RequireAccess>
  );
}
