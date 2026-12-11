import { formatLocale } from "@/i18n/format-locale";
import { themeColor } from "@bizora/ui";
import { ImageResponse } from "next/og";
import { getLocale, getTranslations } from "next-intl/server";
import { priceText } from "../../../../../../components/online/item-text";
import { CARD_SIZES, ShareCard } from "../../../../../../components/online/share-card";
import { cardFonts } from "../../../../../../lib/card-fonts";
import { loadLogoDataUrl } from "../../../../../../lib/public-profile";
import { loadPhotoDataUrl, loadStorefrontItem, siteOrigin } from "../../../../../../lib/storefront";

export const runtime = "nodejs";

/** An item as a picture to post on Instagram or TikTok (ADR-078): its photo, name, price and link. */
export async function GET(request: Request, { params }: { params: Promise<{ handle: string; slug: string; format: string }> }) {
  const { handle, slug, format } = await params;
  if (format !== "square" && format !== "story") return new Response(null, { status: 404 });
  const found = await loadStorefrontItem(handle, slug);
  if (!found) return new Response(null, { status: 404 });
  const { storefront, item } = found;
  const t = await getTranslations("storefront");
  const photo = await loadPhotoDataUrl(handle, item.photos[0]);
  const logo = storefront.hasLogo ? await loadLogoDataUrl(handle) : null;
  const link = `${new URL(await siteOrigin()).host}/${handle}`;
  const image = new ImageResponse(
    <ShareCard format={format} color={storefront.color ?? themeColor} business={storefront.name} title={item.name} line={item.promo ?? item.description} price={priceText(item, storefront.currency, formatLocale(await getLocale()), t)} photos={photo ? [photo] : []} logo={logo} link={link} />,
    { ...CARD_SIZES[format], fonts: await cardFonts(), headers: { "cache-control": "public, max-age=300" } },
  );
  if (new URL(request.url).searchParams.get("download")) image.headers.set("content-disposition", `attachment; filename="${handle}-${slug}-${format}.png"`);
  return image;
}
