import { themeColor } from "@bizora/ui";
import { ImageResponse } from "next/og";
import { CARD_SIZES, ShareCard } from "../../../../components/online/share-card";
import { cardFonts } from "../../../../lib/card-fonts";
import { loadLogoDataUrl } from "../../../../lib/public-profile";
import { loadPhotoDataUrl, loadStorefront, siteOrigin } from "../../../../lib/storefront";

export const runtime = "nodejs";

/** The storefront as a picture to post on Instagram or TikTok (ADR-078): its first photos, name and link. */
export async function GET(request: Request, { params }: { params: Promise<{ handle: string; format: string }> }) {
  const { handle, format } = await params;
  if (format !== "square" && format !== "story") return new Response(null, { status: 404 });
  const storefront = await loadStorefront(handle);
  if (!storefront) return new Response(null, { status: 404 });
  const withPhotos = [...storefront.items.filter((item) => item.featured), ...storefront.items.filter((item) => !item.featured)].filter((item) => item.photos.length > 0);
  const photos = (await Promise.all(withPhotos.slice(0, 4).map((item) => loadPhotoDataUrl(handle, item.photos[0])))).filter((src): src is string => Boolean(src));
  const logo = storefront.hasLogo ? await loadLogoDataUrl(handle) : null;
  const link = `${new URL(await siteOrigin()).host}/${handle}`;
  const image = new ImageResponse(
    <ShareCard format={format} color={storefront.color ?? themeColor} business={storefront.name} title={storefront.name} line={storefront.headline ?? storefront.about} price={null} photos={photos.length === 3 ? photos.slice(0, 2) : photos} logo={logo} link={link} />,
    { ...CARD_SIZES[format], fonts: await cardFonts(), headers: { "cache-control": "public, max-age=300" } },
  );
  if (new URL(request.url).searchParams.get("download")) image.headers.set("content-disposition", `attachment; filename="${handle}-${format}.png"`);
  return image;
}
