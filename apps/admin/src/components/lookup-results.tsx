"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Section } from "@/components/section";
import { adminApi } from "@/lib/admin-api";
import { when } from "@/lib/format";

type Lookup = {
  errors: { code: string; status: number; errorCode: string; message: string; action: string; at: string; businessId: string | null; business: string | null; userId: string | null; person: string | null }[];
  sales: { businessId: string; business: string }[];
};

/** What a support code or a sale number points to (ADR-086). Shown above the business results. */
export function LookupResults({ q }: { q: string }) {
  const t = useTranslations("lookup");
  const [found, setFound] = useState<Lookup | null>(null);

  useEffect(() => {
    setFound(null);
    if (!q) return;
    void adminApi<Lookup>(`/lookup?q=${encodeURIComponent(q)}`)
      .then(setFound)
      .catch(() => undefined);
  }, [q]);

  if (!found || (found.errors.length === 0 && found.sales.length === 0)) return null;
  return (
    <div className="space-y-4">
      {found.errors.length > 0 ? (
        <Section title={t("code", { code: q.toLowerCase() })}>
          <ul className="space-y-2" data-testid="lookup-errors">
            {found.errors.map((error) => (
              <li key={`${error.at}-${error.action}`} className="space-y-1 rounded-card border border-border p-3 text-sm">
                <p className="font-medium">{error.message}</p>
                <p className="text-muted">{t("errorLine", { status: error.status, code: error.errorCode, action: error.action, when: when(error.at) })}</p>
                <p className="flex flex-wrap gap-3">
                  {error.businessId ? (
                    <Link href={`/businesses/${error.businessId}`} className="text-primary underline-offset-2 hover:underline">
                      {error.business}
                    </Link>
                  ) : null}
                  {error.userId ? (
                    <Link href={`/people/${error.userId}`} className="text-primary underline-offset-2 hover:underline">
                      {error.person}
                    </Link>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {found.sales.length > 0 ? (
        <Section title={t("sale", { number: q })}>
          <ul className="space-y-1 text-sm">
            {found.sales.map((sale) => (
              <li key={sale.businessId}>
                <Link href={`/businesses/${sale.businessId}`} className="text-primary underline-offset-2 hover:underline">
                  {sale.business}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
