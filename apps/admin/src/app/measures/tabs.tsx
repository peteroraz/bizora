"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

/** Switches the Pilot measures between businesses and My Books (ADR-124). */
export function MeasuresTabs() {
  const t = useTranslations("measures.tabs");
  const path = usePathname();
  const tabs = [
    { href: "/measures", label: t("businesses") },
    { href: "/measures/my-books", label: t("myBooks") },
  ];
  return (
    <nav aria-label={t("label")} className="flex gap-1 border-b border-border">
      {tabs.map((tab) => {
        const current = path === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${current ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg"}`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
