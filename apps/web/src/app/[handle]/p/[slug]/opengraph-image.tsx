import { formatLocale } from "@/i18n/format-locale";
import { themeColor } from "@bizora/ui";
import { ImageResponse } from "next/og";
import { getLocale, getTranslations } from "next-intl/server";
import { priceText } from "../../../../components/online/item-text";
import { CARD_SIZES, ShareCard } from "../../../../components/online/share-card";
import { cardFonts } from "../../../../lib/card-fonts";
import { loadLogoDataUrl } from "../../../../lib/public-profile";
import { loadPhotoDataUrl, loadStorefrontItem, siteOrigin } from "../../../../lib/storefront";

export const runtime = "nodejs";
export const size = CARD_SIZES.preview;
export const contentType = "image/png";

/** The picture WhatsApp and other apps show when an item's link is shared (ADR-078). */
export default async function ItemPreview({ params }: { params: Promise<{ handle: string; slug: string }> }) {
  const { handle, slug } = await params;
  const found = await loadStorefrontItem(handle, slug);
  if (!found) return new Response(null, { status: 404 });
  const t = await getTranslations("storefront");
  const { storefront, item } = found;
  const photo = await loadPhotoDataUrl(handle, item.photos[0]);
  const logo = storefront.hasLogo ? await loadLogoDataUrl(handle) : null;
  return new ImageResponse(
    <ShareCard format="preview" color={storefront.color ?? themeColor} business={storefront.name} title={item.name} line={item.promo} price={priceText(item, storefront.currency, formatLocale(await getLocale()), t)} photos={photo ? [photo] : []} logo={logo} link={`${new URL(await siteOrigin()).host}/${handle}`} />,
    { ...size, fonts: await cardFonts() },
  );
}
