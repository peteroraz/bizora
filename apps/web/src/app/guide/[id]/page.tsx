import { screenToOpen } from "@bizora/help/search";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { HelpMarkdown } from "../../../components/help-markdown";
import { PublicFooter } from "../../../components/public-footer";
import { GUIDES, guide } from "../../../lib/guides";

export function generateStaticParams() {
  return GUIDES.map((entry) => ({ id: entry.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const entry = guide((await params).id);
  const t = await getTranslations("guide");
  return entry ? { title: t("pageTitle", { title: entry.title }), description: entry.short } : {};
}

/** One guide (ADR-099): the plain answer first, then the steps, a button to open the screen, and related guides. */
export default async function GuidePage({ params }: { params: Promise<{ id: string }> }) {
  const entry = guide((await params).id);
  if (!entry) notFound();
  const t = await getTranslations("guide");
  const screen = screenToOpen(entry, entry.module === "my-books" ? "my-books" : "business");
  const related = entry.related.map((id) => guide(id)).filter((item): item is NonNullable<typeof item> => item !== null);
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-10" data-testid="guide">
      <nav className="text-sm" aria-label={t("breadcrumb")}>
        <Link href="/guide" className="font-semibold text-primary">
          {t("allGuides")}
        </Link>
        <span className="text-muted"> / {t(`groups.${entry.module}`)}</span>
      </nav>
      <h1 className="mt-2 text-3xl font-semibold">{entry.title}</h1>
      <div className="mt-4 rounded-card border border-primary/30 bg-primary/5 p-4" data-testid="guide-short">
        <p className="text-sm font-semibold">{t("inShort")}</p>
        <p className="mt-1">{entry.short}</p>
      </div>
      <article className="mt-6">
        <HelpMarkdown markdown={entry.body} />
      </article>
      {screen ? (
        <p className="mt-6">
          <Link href={screen} className="inline-flex min-h-10 items-center rounded-control bg-primary px-4 text-sm font-medium text-primary-fg" data-testid="guide-open">
            {t("openInBizora")}
          </Link>
        </p>
      ) : null}
      {related.length > 0 ? (
        <section className="mt-8" aria-labelledby="related">
          <h2 id="related" className="text-lg font-semibold">
            {t("related")}
          </h2>
          <ul className="mt-2 space-y-1">
            {related.map((item) => (
              <li key={item.id}>
                <Link href={`/guide/${item.id}`} className="text-primary underline-offset-2 hover:underline">
                  {item.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="mt-8 text-sm text-muted">
        {t("stillStuck")}{" "}
        <Link href="/guide/manual" className="font-medium text-primary">
          {t("manual")}
        </Link>
      </p>
      <PublicFooter />
    </main>
  );
}
