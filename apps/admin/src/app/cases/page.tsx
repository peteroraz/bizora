"use client";

import { Badge, Button, Skeleton, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@bizora/ui";
import { Image as ImageIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useCan } from "@/components/admin-shell";
import { adminApi } from "@/lib/admin-api";
import { caseTone, type CaseStatus } from "@/lib/cases";
import { when } from "@/lib/format";

type Row = { id: string; reference: string; title: string; status: CaseStatus; source: "report" | "staff"; businessId: string | null; business: string | null; personId: string | null; person: string | null; owner: string | null; updatedAt: string; reports: number; screenshot: boolean };
type Listing = { counts: { open: number; waiting: number; unassigned: number }; items: Row[] };

const FILTERS = ["open", "waiting", "solved", "all"] as const;

/** The support inbox (ADR-085): every case, newest activity first. */
export default function CasesPage() {
  const t = useTranslations("cases");
  const errors = useTranslations("errors");
  const allowed = useCan("cases.read");
  const [status, setStatus] = useState<(typeof FILTERS)[number]>("open");
  const [mine, setMine] = useState(false);
  const [listing, setListing] = useState<Listing | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setListing(null);
    try {
      setListing(await adminApi<Listing>(`/cases?status=${status}${mine ? "&mine=true" : ""}`));
    } catch {
      setFailed(true);
    }
  }, [status, mine]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return <p role="alert">{errors("notAllowed")}</p>;
  if (failed) return <p role="alert">{errors("generic")}</p>;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted">{t("lead")}</p>
      </div>
      {listing ? <p className="text-sm text-muted">{t("counts", listing.counts)}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => (
          <Button key={filter} size="sm" variant={status === filter ? "primary" : "outline"} aria-pressed={status === filter} onClick={() => setStatus(filter)}>
            {t(`filters.${filter}`)}
          </Button>
        ))}
        <span className="ml-auto">
          <Switch label={t("mine")} checked={mine} onCheckedChange={setMine} />
        </span>
      </div>
      {!listing ? (
        <Skeleton className="h-64 w-full" />
      ) : listing.items.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.case")}</TableHead>
              <TableHead>{t("columns.business")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead>{t("columns.owner")}</TableHead>
              <TableHead>{t("columns.updated")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listing.items.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <Link href={`/cases/${row.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    {row.reference} · {row.title}
                  </Link>
                  <span className="mt-1 flex items-center gap-2 text-xs text-muted">
                    {row.source === "report" ? t("fromReport", { count: row.reports }) : t("fromStaff")}
                    {row.screenshot ? <ImageIcon className="h-3.5 w-3.5" aria-label={t("hasScreenshot")} /> : null}
                  </span>
                </TableCell>
                <TableCell>
                  {row.businessId ? (
                    <Link href={`/businesses/${row.businessId}`} className="underline-offset-2 hover:underline">
                      {row.business}
                    </Link>
                  ) : (
                    // From My Books (ADR-130): the person, with no business.
                    <Link href={`/people/${row.personId}`} className="underline-offset-2 hover:underline">
                      {t("myBooksPerson", { name: row.person ?? "" })}
                    </Link>
                  )}
                </TableCell>
                <TableCell>
                  <Badge tone={caseTone[row.status]}>{t(`status.${row.status}`)}</Badge>
                </TableCell>
                <TableCell>{row.owner ?? <span className="text-muted">{t("nobody")}</span>}</TableCell>
                <TableCell className="whitespace-nowrap">{when(row.updatedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
