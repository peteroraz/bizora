"use client";

import type { AuthWorkspace } from "@bizora/contracts";
import { DropdownItem, DropdownLabel, DropdownMenu } from "@bizora/ui/dropdown-menu";
import type { ThemeChoice } from "@bizora/ui";
import { BookOpen, Building2, LifeBuoy, Lock, LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

export type AccountMenuProps = {
  trigger: ReactNode;
  displayName: string | undefined;
  email: string | null | undefined;
  roleText: string | null;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  staffMode: boolean;
  workspaces: AuthWorkspace[];
  currentOrganizationId: string | undefined;
  onSwitch: (organizationId: string) => void;
  onLogout: () => void;
};

/** The account menu. Loaded the first time it is tapped, so its code is not part of every screen's first load. */
export default function AccountMenu(props: AccountMenuProps) {
  const t = useTranslations("shell");
  const themeLabels = useTranslations("theme");
  const router = useRouter();
  const pathname = usePathname();
  // My Books (ADR-113): offered to the people it is switched on for. Asked when the menu first opens.
  const [myBooks, setMyBooks] = useState(false);
  useEffect(() => {
    if (props.staffMode) return;
    void fetch("/api/v1/spaces", { credentials: "include" })
      .then(async (response) => (response.ok ? setMyBooks(Boolean((await response.json()).data?.features?.my_books)) : undefined))
      .catch(() => undefined);
  }, [props.staffMode]);
  return (
    <DropdownMenu label={t("account")} trigger={props.trigger} defaultOpen>
      <DropdownLabel>
        <span className="block text-sm font-medium text-fg">{props.displayName}</span>
        <span className="block">{props.email}</span>
        <span className="mt-1 block">{props.roleText}</span>
      </DropdownLabel>
      {(["light", "dark", "system"] as ThemeChoice[]).map((choice) => (
        <DropdownItem key={choice} onSelect={() => props.onTheme(choice)}>
          {themeLabels(choice)}
          {props.theme === choice ? t("currentSuffix") : ""}
        </DropdownItem>
      ))}
      {!props.staffMode && props.workspaces.length > 1 ? (
        <>
          <DropdownLabel>{t("switchBusiness")}</DropdownLabel>
          {props.workspaces.map((workspace) => {
            const current = workspace.organizationId === props.currentOrganizationId;
            return (
              <DropdownItem
                key={workspace.organizationId}
                onSelect={() => {
                  if (!current) props.onSwitch(workspace.organizationId);
                }}
              >
                <span className="inline-flex items-center gap-2">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                  {workspace.organizationName}
                  {current ? t("currentSuffix") : ""}
                </span>
              </DropdownItem>
            );
          })}
        </>
      ) : null}
      {myBooks ? (
        <DropdownItem onSelect={() => router.push("/me")}>
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-4 w-4" aria-hidden="true" /> {t("myBooks")}
          </span>
        </DropdownItem>
      ) : null}
      <DropdownItem onSelect={() => router.push(`/app/help?from=${encodeURIComponent(pathname ?? "/app")}`)}>
        <span className="inline-flex items-center gap-2">
          <LifeBuoy className="h-4 w-4" aria-hidden="true" /> {t("help")}
        </span>
      </DropdownItem>
      <DropdownItem onSelect={props.onLogout}>
        <span className="inline-flex items-center gap-2">
          {props.staffMode ? <Lock className="h-4 w-4" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}{" "}
          {props.staffMode ? t("lock") : t("logout")}
        </span>
      </DropdownItem>
    </DropdownMenu>
  );
}
