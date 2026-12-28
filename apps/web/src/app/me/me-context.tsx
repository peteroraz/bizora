"use client";

import { createContext, useContext } from "react";

export type MeAccount = {
  user: { id: string; email: string | null; displayName: string };
  workspaces: { organizationId: string; organizationName: string }[];
  features: { my_books: boolean; cooperatives: boolean };
  myBooksPlan: {
    code: string;
    name: string;
    limits: { books: number } & Record<string, number>;
  };
};

const MeContext = createContext<MeAccount | null>(null);
export const MeProvider = MeContext.Provider;

/** The signed-in person on the My Books screens (ADR-113). Only used under app/me, inside MeShell. */
export function useMe(): MeAccount {
  const value = useContext(MeContext);
  if (!value) throw new Error("me-shell");
  return value;
}
