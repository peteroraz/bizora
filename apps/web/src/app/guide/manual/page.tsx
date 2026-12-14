import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { HelpMarkdown } from "../../../components/help-markdown";
import { PrintButton } from "../../../components/print-button";
import { PublicFooter } from "../../../components/public-footer";
import { guidesByGroup } from "../../../lib/guides";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guide");
  return { title: t("manualTitle"), description: t("manualLead") };
}

/** The Bukzora user manual (ADR-099): every guide on one page, with contents, to read, print or save as a PDF. */
export default async function ManualPage() {
  const t = await getTranslations("guide");
  const groups = guidesByGroup();
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-10 print:py-0" data-testid="manual">
      <nav className="text-sm print:hidden">
        <Link href="/guide" className="font-semibold text-primary">
          {t("allGuides")}
        </Link>
      </nav>
      <h1 className="mt-2 text-3xl font-semibold">{t("manualTitle")}</h1>
      <p className="mt-2 text-muted">{t("manualLead")}</p>
      <div className="mt-4 print:hidden">
        <PrintButton label={t("print")} />
      </div>
      <nav aria-label={t("contents")} className="mt-6 rounded-card border border-border p-4 text-sm">
        <p className="font-medium">{t("contents")}</p>
        <ol className="mt-2 space-y-3">
          {groups.map(({ group, guides }) => (
            <li key={group}>
              <a href={`#${group}`} className="font-medium text-primary">
                {t(`groups.${group}`)}
              </a>
              <ol className="mt-1 grid gap-1 pl-4 sm:grid-cols-2">
                {guides.map((entry) => (
                  <li key={entry.id}>
                    <a href={`#${entry.id}`} className="text-primary underline-offset-2 hover:underline">
                      {entry.title}
                    </a>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      </nav>
      <div className="mt-8 space-y-12">
        {groups.map(({ group, guides }) => (
          <section key={group} id={group} className="scroll-mt-6 space-y-10 print:break-before-page">
            <h2 className="text-2xl font-semibold">{t(`groups.${group}`)}</h2>
            {guides.map((entry) => (
              <article key={entry.id} id={entry.id} className="scroll-mt-6 space-y-3 print:break-inside-avoid-page">
                <h3 className="text-xl font-semibold">{entry.title}</h3>
                <p className="rounded-card bg-secondary p-3 text-sm">
                  <strong>{t("inShort")}</strong> {entry.short}
                </p>
                <HelpMarkdown markdown={entry.body} />
              </article>
            ))}
          </section>
        ))}
      </div>
      <PublicFooter />
    </main>
  );
}
