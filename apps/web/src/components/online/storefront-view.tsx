import type { PublicStorefront } from "@bizora/contracts";
import { themeColor } from "@bizora/ui";
import { getTranslations } from "next-intl/server";
import { formatPhone } from "../../i18n/format";
import { ItemCard } from "./item-card";
import { groupAnchor, groupItems, whatsappHref } from "./item-text";
import { ShareRow } from "./share-row";

/**
 * A business's storefront (ADR-078): built for a phone opened from WhatsApp. The business's own colour is the only
 * accent; the photos carry the page. Ordering is a WhatsApp message, so the main button is always in reach.
 */
export async function StorefrontView({ storefront, url }: { storefront: PublicStorefront; url: string }) {
  const t = await getTranslations("storefront");
  const color = storefront.color ?? themeColor;
  const featured = storefront.items.filter((item) => item.featured);
  const { named, rest } = groupItems(storefront.items.filter((item) => !item.featured));
  const order = storefront.whatsapp ? whatsappHref(storefront.whatsapp, t("orderText", { business: storefront.name, link: url })) : null;
  return (
    <div className="min-h-screen bg-card pb-24 text-fg sm:pb-10" data-testid="storefront">
      <div className="h-2" style={{ backgroundColor: color }} aria-hidden="true" />
      <main className="mx-auto max-w-3xl px-4">
        <header className="flex items-start gap-4 pb-6 pt-6 sm:pt-10">
          {storefront.hasLogo ? (
            <img src={`/api/v1/public/profiles/${storefront.handle}/logo`} alt="" className="h-16 w-16 shrink-0 rounded-card object-contain sm:h-20 sm:w-20" />
          ) : (
            <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-card text-3xl font-semibold text-white sm:h-20 sm:w-20" style={{ backgroundColor: color }}>
              {storefront.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 space-y-1">
            <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{storefront.name}</h1>
            {storefront.headline ?? storefront.about ? <p className="text-base text-muted">{storefront.headline ?? storefront.about}</p> : null}
            {storefront.address ? <p className="text-sm text-muted">{storefront.address}</p> : null}
            {storefront.hours ? <p className="text-sm text-muted">{t("hours", { hours: storefront.hours })}</p> : null}
          </div>
        </header>

        <div className="hidden gap-2 pb-6 sm:flex">
          {order ? (
            <a href={order} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center rounded-control px-5 font-medium text-white" style={{ backgroundColor: color }}>
              {t("whatsapp")}
            </a>
          ) : null}
          {storefront.phone ? (
            <a href={`tel:${storefront.phone}`} className="inline-flex h-11 items-center rounded-control border border-border px-5 font-medium">
              {t("callNumber", { phone: formatPhone(storefront.phone) })}
            </a>
          ) : null}
        </div>

        {named.length > 1 || (named.length > 0 && rest.length > 0) ? (
          <nav aria-label={t("all")} className="-mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1">
            {named.map(([name]) => (
              <a key={name} href={`#${groupAnchor(name)}`} className="shrink-0 rounded-pill border border-border px-3 py-1.5 text-sm hover:bg-sidebar">
                {name}
              </a>
            ))}
            {rest.length > 0 ? (
              <a href={`#${groupAnchor("other")}`} className="shrink-0 rounded-pill border border-border px-3 py-1.5 text-sm hover:bg-sidebar">
                {t("other")}
              </a>
            ) : null}
          </nav>
        ) : null}

        {storefront.items.length === 0 ? <p className="py-10 text-muted">{t("empty")}</p> : null}

        {named.length === 0 ? (
          // A short list: one grid, featured items first, the first one wide on phones.
          <div className="mb-10 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3">
            {[...featured, ...rest].map((item, index) => (
              <ItemCard key={item.slug} handle={storefront.handle} item={item} currency={storefront.currency} color={color} wide={index === 0 && item.featured && (featured.length + rest.length) % 2 === 1} />
            ))}
          </div>
        ) : (
          <>
            {featured.length > 0 ? (
              <section aria-labelledby="group-featured" className="mb-10">
                <h2 id="group-featured" className="mb-3 text-lg font-semibold">
                  {t("featured")}
                </h2>
                <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3">
                  {featured.map((item, index) => (
                    <ItemCard key={item.slug} handle={storefront.handle} item={item} currency={storefront.currency} color={color} wide={index === 0 && featured.length % 2 === 1} />
                  ))}
                </div>
              </section>
            ) : null}
            {[...named, ...(rest.length > 0 ? ([["", rest]] as const) : [])].map(([name, items]) => (
              <section key={name || "other"} aria-labelledby={groupAnchor(name || "other")} className="mb-10 scroll-mt-4">
                <h2 id={groupAnchor(name || "other")} className="mb-3 text-lg font-semibold">
                  {name || t("other")}
                </h2>
                <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3">
                  {items.map((item) => (
                    <ItemCard key={item.slug} handle={storefront.handle} item={item} currency={storefront.currency} color={color} />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}

        <footer className="space-y-6 border-t border-border py-8">
          <ShareRow url={url} title={storefront.name} cardBase={`/${storefront.handle}/card`} label={t("share")} />
          <p className="text-xs text-muted">
            {t("footer")}{" "}
            <a href="/" className="text-primary underline-offset-2 hover:underline">
              {t("footerLink")}
            </a>
          </p>
        </footer>
      </main>

      {order || storefront.phone ? (
        <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-card/95 p-3 backdrop-blur sm:hidden">
          {order ? (
            <a href={order} target="_blank" rel="noreferrer" className="flex h-12 flex-1 items-center justify-center rounded-control font-semibold text-white" style={{ backgroundColor: color }}>
              {t("whatsapp")}
            </a>
          ) : null}
          {storefront.phone ? (
            <a href={`tel:${storefront.phone}`} className="flex h-12 items-center justify-center rounded-control border border-border px-5 font-medium">
              {t("call")}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
