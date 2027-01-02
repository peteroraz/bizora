import type { PublicStorefront } from "@bizora/contracts";
import { themeColor } from "@bizora/ui";
import { getTranslations } from "next-intl/server";
import { formatPhone } from "../../i18n/format";
import { ContactBar } from "./contact-bar";
import { EnquiryButton } from "./enquiry-button";
import { ItemCard } from "./item-card";
import { groupAnchor, groupItems, whatsappHref } from "./item-text";
import { OrderListBar } from "./order-list-bar";
import { ShareRow } from "./share-row";
import { ShopFilter } from "./shop-filter";
import { StorefrontFooter } from "./storefront-footer";
import { orderPay, PayLink, StorefrontPayGate } from "./storefront-pay";

/**
 * A storefront's goods and services (ADR-078, ADR-079): search and group chips, featured items first, then the rest
 * by group. Customers add items to a list and send it as one WhatsApp message.
 */
export async function StorefrontView({ storefront, url }: { storefront: PublicStorefront; url: string }) {
  const t = await getTranslations("storefront");
  const color = storefront.color ?? themeColor;
  const featured = storefront.items.filter((item) => item.featured);
  const { named, rest } = groupItems(storefront.items.filter((item) => !item.featured));
  const groups = [...new Set(storefront.items.map((item) => item.category?.trim()).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b));
  const order = storefront.whatsapp ? whatsappHref(storefront.whatsapp, t("orderText", { business: storefront.name, link: url })) : null;
  const listable = Boolean(storefront.whatsapp);
  const card = (item: PublicStorefront["items"][number], wide?: boolean) => (
    <ItemCard key={item.slug} handle={storefront.handle} item={item} currency={storefront.currency} color={color} today={storefront.today} wide={wide} listable={listable} />
  );
  return (
    <div className="min-h-screen bg-card pb-24 text-fg" data-testid="storefront" style={{ ["--brand" as string]: color }}>
      <div className="h-2" style={{ backgroundColor: color }} aria-hidden="true" />
      <main className="mx-auto max-w-3xl px-4">
        <header className="flex items-center gap-3 pb-4 pt-4 sm:pt-8">
          <a href={`/${storefront.handle}`} className="flex min-w-0 items-center gap-3" aria-label={t("backHome", { business: storefront.name })}>
            {storefront.hasLogo ? (
              <img src={`/api/v1/public/profiles/${storefront.handle}/logo`} alt="" className="h-12 w-12 shrink-0 rounded-card object-contain" />
            ) : (
              <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-card text-2xl font-semibold text-white" style={{ backgroundColor: color }}>
                {storefront.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-lg font-semibold leading-tight">{storefront.name}</span>
              <span className="block text-sm text-muted">{t("goodsTitle")}</span>
            </span>
          </a>
          <span className="flex-1" />
          {order ? (
            <a href={order} target="_blank" rel="noreferrer" className="hidden h-10 shrink-0 items-center rounded-control px-4 text-sm font-medium text-white sm:inline-flex" style={{ backgroundColor: color }}>
              {t("whatsapp")}
            </a>
          ) : null}
          {storefront.phone ? (
            <a href={`tel:${storefront.phone}`} className="hidden h-10 shrink-0 items-center rounded-control border border-border px-4 text-sm font-medium sm:inline-flex">
              {t("callNumber", { phone: formatPhone(storefront.phone) })}
            </a>
          ) : null}
        </header>

        <div className="sticky top-0 z-20 -mx-4 bg-card/95 px-4 pb-3 pt-2 backdrop-blur">
          <ShopFilter groups={groups} color={color} targetId="shop-items" />
        </div>

        <div id="shop-items" className="pt-4">
          {storefront.items.length === 0 ? <p className="py-10 text-muted">{t("empty")}</p> : null}
          {named.length === 0 ? (
            <div className="mb-10 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3" data-section="">
              {[...featured, ...rest].map((item, index) => card(item, index === 0 && item.featured && (featured.length + rest.length) % 2 === 1))}
            </div>
          ) : (
            <>
              {featured.length > 0 ? (
                <section aria-labelledby="group-featured" className="mb-10" data-section="">
                  <h2 id="group-featured" className="mb-3 text-lg font-semibold">
                    {t("featured")}
                  </h2>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3">{featured.map((item, index) => card(item, index === 0 && featured.length % 2 === 1))}</div>
                </section>
              ) : null}
              {[...named, ...(rest.length > 0 ? ([["", rest]] as const) : [])].map(([name, items]) => (
                <section key={name || "other"} aria-labelledby={groupAnchor(name || "other")} className="mb-10 scroll-mt-24" data-section="">
                  <h2 id={groupAnchor(name || "other")} className="mb-3 text-lg font-semibold">
                    {name || t("other")}
                  </h2>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3">{items.map((item) => card(item))}</div>
                </section>
              ))}
            </>
          )}
        </div>

        <section className="mb-8 rounded-card border border-border p-4">
          <EnquiryButton handle={storefront.handle} business={storefront.name} color={color} wide />
        </section>

        <footer className="space-y-6 border-t border-border py-8">
          <ShareRow url={url} title={storefront.name} cardBase={`/${storefront.handle}/card`} label={t("share")} />
          <PayLink storefront={storefront} />
          <StorefrontFooter />
        </footer>
      </main>
      <StorefrontPayGate storefront={storefront} color={color} />
      {storefront.whatsapp ? (
        <OrderListBar
          handle={storefront.handle}
          business={storefront.name}
          whatsapp={storefront.whatsapp}
          currency={storefront.currency}
          link={url}
          color={color}
          pay={await orderPay(storefront)}
          fallback={<ContactBar order={order} phone={storefront.phone} color={color} label={t("whatsapp")} call={t("call")} />}
        />
      ) : (
        <ContactBar order={order} phone={storefront.phone} color={color} label={t("whatsapp")} call={t("call")} />
      )}
    </div>
  );
}
