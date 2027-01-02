import { formatLocale } from "@/i18n/format-locale";
import { themeColor } from "@bizora/ui";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AddToList } from "../../../../components/online/add-to-list";
import { JsonLd } from "../../../../components/json-ld";
import { ContactBar } from "../../../../components/online/contact-bar";
import { orderPay, StorefrontPayGate } from "../../../../components/online/storefront-pay";
import { priceText, unitText, whatsappHref } from "../../../../components/online/item-text";
import { OrderListBar } from "../../../../components/online/order-list-bar";
import { EnquiryButton } from "../../../../components/online/enquiry-button";
import { ShareRow } from "../../../../components/online/share-row";
import { formatPhone } from "../../../../i18n/format";
import { itemSchema } from "../../../../lib/search-engines";
import { loadStorefrontItem, photoSrc, siteOrigin } from "../../../../lib/storefront";

type Params = { params: Promise<{ handle: string; slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle, slug } = await params;
  const found = await loadStorefrontItem(handle, slug);
  if (!found) return { robots: { index: false, follow: false } };
  const { storefront, item } = found;
  const t = await getTranslations("storefront");
  const price = priceText(item, storefront.currency, formatLocale(await getLocale()), t);
  const description = [price, item.description].filter(Boolean).join(". ") || storefront.name;
  return {
    title: `${item.name} | ${storefront.name}`,
    description,
    robots: storefront.showOnGoogle ? { index: true, follow: true } : { index: false, follow: false },
    alternates: { canonical: `/${storefront.handle}/p/${item.slug}` },
    openGraph: { title: item.name, description, siteName: storefront.name, type: "website", url: `/${storefront.handle}/p/${item.slug}` },
  };
}

/** One item on a storefront (ADR-078): its photos, price, stock in words, and a WhatsApp message ready to send. */
export default async function StorefrontItemPage({ params }: Params) {
  const { handle, slug } = await params;
  const found = await loadStorefrontItem(handle, slug);
  if (!found) notFound();
  const { storefront, item } = found;
  const t = await getTranslations("storefront");
  const locale = formatLocale(await getLocale());
  const color = storefront.color ?? themeColor;
  const origin = await siteOrigin();
  const url = `${origin}/${storefront.handle}/p/${item.slug}`;
  const price = priceText(item, storefront.currency, locale, t);
  const unit = unitText(item, t);
  const ask = storefront.whatsapp ? whatsappHref(storefront.whatsapp, t("askText", { business: storefront.name, item: item.name, link: url })) : null;
  return (
    <div className="min-h-screen bg-card pb-24 text-fg sm:pb-10" data-testid="storefront-item-page">
      {/* ADR-139: the item described for search engines (price and stock only as the page shows them). */}
      {storefront.showOnGoogle ? <JsonLd data={itemSchema(storefront, item, origin, item.photos.map((photo) => `${origin}${photoSrc(storefront.handle, photo)}`))} /> : null}
      <div className="h-2" style={{ backgroundColor: color }} aria-hidden="true" />
      <main className="mx-auto max-w-3xl px-4 pt-4">
        <a href={`/${storefront.handle}/shop`} className="inline-flex h-10 items-center text-sm text-muted hover:text-fg hover:underline">
          {t("back", { business: storefront.name })}
        </a>
        <div className="mt-2 grid gap-6 sm:grid-cols-2 sm:gap-8">
          <section aria-label={t("photos", { item: item.name })} className="-mx-4 sm:mx-0">
            {item.photos.length > 0 ? (
              <div className="flex snap-x snap-mandatory overflow-x-auto sm:rounded-card">
                {item.photos.map((photo, index) => (
                  <div key={photo.id} className="relative aspect-square w-full shrink-0 snap-center bg-[color-mix(in_srgb,var(--brand)_10%,var(--card))]" style={{ ["--brand" as string]: color }}>
                    <Image src={photoSrc(storefront.handle, photo)} alt={t("photo", { n: index + 1, total: item.photos.length, item: item.name })} fill priority={index === 0} sizes="(min-width: 640px) 384px, 100vw" className="object-cover" />
                  </div>
                ))}
              </div>
            ) : (
              <div aria-hidden="true" className="flex aspect-square items-center justify-center bg-[color-mix(in_srgb,var(--brand)_10%,var(--card))] text-7xl font-semibold sm:rounded-card" style={{ ["--brand" as string]: color, color }}>
                {item.name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </section>
          <section className="space-y-4">
            <div className="space-y-2">
              {item.isNew || item.promo ? (
                <p className="flex flex-wrap gap-1">
                  {item.isNew ? <span className="rounded-pill border border-border px-2 py-0.5 text-xs font-semibold">{t("new")}</span> : null}
                  {item.promo ? (
                    <span className="rounded-pill px-2 py-0.5 text-xs font-semibold text-white" style={{ backgroundColor: color }}>
                      {item.promo}
                    </span>
                  ) : null}
                </p>
              ) : null}
              <h1 className="text-2xl font-semibold leading-tight tracking-tight">{item.name}</h1>
              {price ? (
                <p className="text-2xl font-semibold tabular-nums">
                  {price}
                  {unit ? <span className="ml-1.5 text-sm font-normal text-muted">{unit}</span> : null}
                </p>
              ) : null}
              {item.availability ? <p className="text-sm font-medium">{t(`availability.${item.availability}`)}</p> : null}
              {item.kind === "service" ? <p className="text-sm text-muted">{t("service")}</p> : null}
            </div>
            {item.description ? <p className="whitespace-pre-line text-base leading-relaxed">{item.description}</p> : null}
            {storefront.whatsapp && item.availability !== "out" ? (
              <AddToList handle={storefront.handle} item={{ slug: item.slug, name: item.name, priceMinor: item.priceMode === "price" ? item.priceMinor : null, unit: item.unit }} color={color} />
            ) : null}
            <EnquiryButton handle={storefront.handle} business={storefront.name} item={{ slug: item.slug, name: item.name }} color={color} wide />
            <div className="hidden flex-wrap gap-2 sm:flex">
              {ask ? (
                <a href={ask} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center rounded-control px-5 font-medium text-white" style={{ backgroundColor: color }}>
                  {t("ask")}
                </a>
              ) : null}
              {storefront.phone ? (
                <a href={`tel:${storefront.phone}`} className="inline-flex h-11 items-center rounded-control border border-border px-5 font-medium">
                  {t("callNumber", { phone: formatPhone(storefront.phone) })}
                </a>
              ) : null}
            </div>
            <div className="border-t border-border pt-4">
              <ShareRow url={url} title={`${item.name}, ${storefront.name}`} cardBase={`/${storefront.handle}/p/${item.slug}/card`} label={t("share")} />
            </div>
          </section>
        </div>
      </main>
      <StorefrontPayGate storefront={storefront} color={color} />
      {storefront.whatsapp ? (
        <OrderListBar
          handle={storefront.handle}
          business={storefront.name}
          whatsapp={storefront.whatsapp}
          currency={storefront.currency}
          link={`${await siteOrigin()}/${storefront.handle}`}
          color={color}
          pay={await orderPay(storefront)}
          fallback={<ContactBar order={ask} phone={storefront.phone} color={color} label={t("ask")} call={t("call")} />}
        />
      ) : (
        <ContactBar order={ask} phone={storefront.phone} color={color} label={t("ask")} call={t("call")} />
      )}
    </div>
  );
}
