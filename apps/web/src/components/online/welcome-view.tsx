import type { PublicStorefront } from "@bizora/contracts";
import { themeColor } from "@bizora/ui";
import { getTranslations } from "next-intl/server";
import { formatPhone } from "../../i18n/format";
import { homePhotoSrc, photoSrc } from "../../lib/storefront";
import { ContactBar } from "./contact-bar";
import { EnquiryButton } from "./enquiry-button";
import { ItemCard } from "./item-card";
import { whatsappHref } from "./item-text";
import { OrderListBar } from "./order-list-bar";
import { ShareRow } from "./share-row";
import { Slideshow } from "./slideshow";
import { StorefrontFooter } from "./storefront-footer";
import { orderPay, PayLink, StorefrontPayGate } from "./storefront-pay";

/**
 * A storefront's welcome page (ADR-079): the owner's photos, full width, with one big button into the goods and
 * services. Under it, what customers ask first (where, when, how to reach you) and short rows of deals, new and
 * featured items, so a visitor who does not tap still sees what is on offer.
 */
export async function WelcomeView({ storefront, url }: { storefront: PublicStorefront; url: string }) {
  const t = await getTranslations("storefront");
  const color = storefront.color ?? themeColor;
  const shop = `/${storefront.handle}/shop`;
  // The owner's welcome photos; without any, the first item photos (featured first); without those, the colour.
  const photos = storefront.homePhotos.length
    ? storefront.homePhotos.map((photo) => homePhotoSrc(storefront.handle, photo))
    : [...storefront.items.filter((item) => item.featured), ...storefront.items.filter((item) => !item.featured)]
        .flatMap((item) => (item.photos[0] ? [photoSrc(storefront.handle, item.photos[0])] : []))
        .slice(0, 6);
  const deals = storefront.items.filter((item) => item.promo);
  const fresh = storefront.items.filter((item) => item.isNew && !item.promo);
  const featured = storefront.items.filter((item) => item.featured && !item.promo && !item.isNew);
  const order = storefront.whatsapp ? whatsappHref(storefront.whatsapp, t("orderText", { business: storefront.name, link: url })) : null;
  const listable = Boolean(storefront.whatsapp);
  const strip = (title: string, items: PublicStorefront["items"], id: string) =>
    items.length > 0 ? (
      <section aria-labelledby={id} className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={id} className="text-lg font-semibold">
            {title}
          </h2>
          <a href={shop} className="text-sm font-medium hover:underline" style={{ color }}>
            {t("welcome.seeAll")}
          </a>
        </div>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
          {items.slice(0, 12).map((item) => (
            <ItemCard key={item.slug} handle={storefront.handle} item={item} currency={storefront.currency} color={color} today={storefront.today} strip listable={listable} />
          ))}
        </div>
      </section>
    ) : null;

  return (
    <div className="min-h-screen bg-card pb-24 text-fg" data-testid="storefront-welcome">
      <section className="relative flex min-h-[78svh] flex-col overflow-hidden text-white" style={{ backgroundColor: color }}>
        {photos.length > 0 ? <Slideshow photos={photos} name={storefront.name} /> : null}
        {/* Darker towards the bottom, so the button and words read on any photo. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/70" />
        <div className="pointer-events-none relative mx-auto flex w-full max-w-3xl flex-1 flex-col justify-between px-4 pb-8 pt-10">
          <div className="flex items-center gap-3">
            {storefront.hasLogo ? (
              <img src={`/api/v1/public/profiles/${storefront.handle}/logo`} alt="" className="h-14 w-14 rounded-card bg-white object-contain p-1 shadow" />
            ) : null}
          </div>
          <a
            href={shop}
            className="pointer-events-auto block rounded-[1.75rem] px-6 py-6 text-center shadow-xl ring-1 ring-white/25 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white sm:py-8"
            style={{ backgroundColor: color }}
            data-testid="welcome-button"
          >
            <span className="block text-balance text-3xl font-bold leading-tight tracking-tight sm:text-4xl">{t("welcome.title", { business: storefront.name })}</span>
            <span className="mt-2 block text-base font-medium text-white/90">{t("welcome.subtitle")}</span>
          </a>
        </div>
      </section>

      <main className="mx-auto max-w-3xl space-y-10 px-4 pt-8">
        <section className="space-y-3">
          {storefront.headline ?? storefront.about ? <p className="text-lg leading-snug">{storefront.headline ?? storefront.about}</p> : null}
          <div className="space-y-1 text-sm text-muted">
            {storefront.hours ? <p>{t("hours", { hours: storefront.hours })}</p> : null}
            {storefront.address ? (
              <p>
                {storefront.address}{" "}
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(storefront.address)}`} target="_blank" rel="noreferrer" className="font-medium underline-offset-2 hover:underline" style={{ color }}>
                  {t("welcome.directions")}
                </a>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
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
        </section>

        {strip(t("welcome.deals"), deals, "strip-deals")}
        {strip(t("welcome.new"), fresh, "strip-new")}
        {strip(t("featured"), featured, "strip-featured")}

        <a href={shop} className="flex h-14 w-full items-center justify-center rounded-control border-2 text-base font-semibold" style={{ borderColor: color, color }}>
          {t("welcome.seeEverything", { count: storefront.items.length })}
        </a>

        {/* ADR-080: a question for the business, without needing WhatsApp. */}
        <EnquiryButton handle={storefront.handle} business={storefront.name} color={color} wide />

        <footer className="space-y-6 border-t border-border py-8">
          <ShareRow url={url} title={storefront.name} cardBase={`/${storefront.handle}/card`} label={t("share")} />
          <PayLink storefront={storefront} />
          <StorefrontFooter />
        </footer>
      </main>
      <StorefrontPayGate storefront={storefront} color={color} />
      {storefront.whatsapp ? (
        <OrderListBar handle={storefront.handle} business={storefront.name} whatsapp={storefront.whatsapp} currency={storefront.currency} link={url} color={color} pay={await orderPay(storefront)} fallback={null} />
      ) : null}
      {!storefront.whatsapp ? <ContactBar order={order} phone={storefront.phone} color={color} label={t("whatsapp")} call={t("call")} /> : null}
    </div>
  );
}
