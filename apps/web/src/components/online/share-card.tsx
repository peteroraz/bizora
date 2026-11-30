import { shareCardColors as c } from "@bizora/ui";
import { CARD_FONT } from "../../lib/card-fonts";

export const CARD_SIZES = { square: { width: 1080, height: 1080 }, story: { width: 1080, height: 1920 }, preview: { width: 1200, height: 630 } } as const;
export type CardFormat = keyof typeof CARD_SIZES;

/**
 * A picture of a storefront or an item, drawn on the server for sharing (ADR-078): the photo, the name, the price
 * and the link in words, in the business's colour. Instagram and TikTok posts use the square and story sizes.
 * Nothing in it comes from the business's records beyond what the storefront itself shows.
 */
export function ShareCard({
  format,
  color,
  business,
  title,
  line,
  price,
  photos,
  logo,
  link,
}: {
  format: CardFormat;
  color: string;
  business: string;
  title: string;
  line: string | null;
  price: string | null;
  photos: string[];
  logo: string | null;
  link: string;
}) {
  const { width, height } = CARD_SIZES[format];
  const wide = format === "preview";
  const pad = wide ? 56 : 72;
  const photoBox = wide ? { width: 518, height: 518 } : { width: width - pad * 2, height: format === "story" ? 1080 : 540 };
  const grid = photos.length > 1 && !wide;
  return (
    <div style={{ width, height, display: "flex", flexDirection: wide ? "row" : "column", background: c.background, fontFamily: CARD_FONT, padding: pad, gap: wide ? 48 : 40 }}>
      <div style={{ display: "flex", flexWrap: "wrap", width: photoBox.width, height: photoBox.height, borderRadius: 32, overflow: "hidden", background: color }}>
        {photos.length === 0 ? (
          <div style={{ display: "flex", width: "100%", height: "100%", alignItems: "center", justifyContent: "center", color: c.onBrand, fontSize: 260, fontWeight: 700 }}>{title.slice(0, 1).toUpperCase()}</div>
        ) : grid ? (
          photos.slice(0, 4).map((src, index) => (
            <img key={index} src={src} alt="" width={photoBox.width / 2} height={photoBox.height / (photos.length > 2 ? 2 : 1)} style={{ objectFit: "cover" }} />
          ))
        ) : (
          <img src={photos[0]} alt="" width={photoBox.width} height={photoBox.height} style={{ objectFit: "cover" }} />
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: wide ? "center" : "flex-start" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          {logo ? <img src={logo} alt="" width={wide ? 64 : 88} height={wide ? 64 : 88} style={{ objectFit: "contain", borderRadius: 16 }} /> : null}
          {business !== title ? <div style={{ display: "flex", fontSize: wide ? 30 : 40, color: c.muted }}>{business}</div> : null}
        </div>
        <div style={{ display: "flex", fontSize: wide ? 60 : format === "story" ? 88 : 72, fontWeight: 700, color: c.ink, lineHeight: 1.15, marginTop: wide ? 24 : 16 }}>{title.slice(0, 80)}</div>
        {price ? <div style={{ display: "flex", fontSize: wide ? 52 : 68, fontWeight: 700, color, marginTop: 20 }}>{price}</div> : null}
        {line ? <div style={{ display: "flex", fontSize: wide ? 28 : 38, color: c.muted, marginTop: 20, lineHeight: 1.3 }}>{line.slice(0, 120)}</div> : null}
        <div style={{ display: "flex", flex: 1 }} />
        <div style={{ display: "flex", flexShrink: 0, alignSelf: "flex-start", fontSize: wide ? 28 : 36, lineHeight: 1.3, fontWeight: 700, color: c.onBrand, background: color, borderRadius: 999, padding: wide ? "12px 28px" : "16px 36px", marginTop: 24 }}>{link}</div>
      </div>
    </div>
  );
}
