import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { GuideSearch } from "../../components/guide-search";
import { PublicFooter } from "../../components/public-footer";
import { guidesByGroup } from "../../lib/guides";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guide");
  return { title: t("metaTitle"), description: t("metaDescription") };
}

/** Every Bukzora guide, by part of the app, open to anyone (ADR-099). */
export default async function GuidesPage() {
  const t = await getTranslations("guide");
  const groups = guidesByGroup();
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-10" data-testid="guides">
      <Link href="/" className="text-sm font-semibold text-primary">
        {t("brand")}
      </Link>
      <h1 className="mt-2 text-3xl font-semibold">{t("title")}</h1>
      <p className="mt-2 max-w-prose text-muted">{t("lead")}</p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <Link href="/guide/getting-started-first-week" className="inline-flex min-h-10 items-center rounded-control bg-primary px-4 font-medium text-primary-fg">
          {t("startHere")}
        </Link>
        <Link href="/guide/manual" className="inline-flex min-h-10 items-center rounded-control border border-border px-4 font-medium" data-testid="open-manual">
          {t("manual")}
        </Link>
      </div>
      <GuideSearch />
      <div className="mt-8 space-y-8">
        {groups.map(({ group, guides }) => (
          <section key={group} aria-labelledby={`group-${group}`}>
            <h2 id={`group-${group}`} className="text-lg font-semibold">
              {t(`groups.${group}`)}
            </h2>
            <ul className="mt-2 divide-y divide-border rounded-card border border-border">
              {guides.map((entry) => (
                <li key={entry.id}>
                  <Link href={`/guide/${entry.id}`} className="block p-3 hover:bg-secondary">
                    <span className="font-medium text-primary">{entry.title}</span>
                    <span className="mt-0.5 block text-sm text-muted">{entry.short}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <PublicFooter />
    </main>
  );
}
