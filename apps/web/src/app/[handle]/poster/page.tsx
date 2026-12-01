import { shareCardColors, themeColor } from "@bizora/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import QRCode from "qrcode";
import { PrintButton } from "../../../components/online/print-button";
import { formatPhone } from "../../../i18n/format";
import { loadStorefront, siteOrigin } from "../../../lib/storefront";

type Params = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  return { title: storefront ? storefront.name : undefined, robots: { index: false, follow: false } };
}

/**
 * A poster for the shop's wall or counter (ADR-081): the business's name, a big QR code to its storefront, and the
 * link in words. Made for an A4 page; prints in black and the business's colour, and scans from a photocopy.
 */
export default async function StorefrontPosterPage({ params }: Params) {
  const { handle } = await params;
  const storefront = await loadStorefront(handle);
  if (!storefront) notFound();
  const t = await getTranslations("storefront.poster");
  const color = storefront.color ?? themeColor;
  const link = `${await siteOrigin()}/${storefront.handle}`;
  // The QR code is drawn here from the link alone, dark ink on white: the most reliable to scan.
  const qr = await QRCode.toString(`${link}?via=poster`, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: shareCardColors.ink, light: shareCardColors.background } });
  return (
    <div className="min-h-screen bg-sidebar py-6 print:bg-white print:py-0" data-testid="storefront-poster">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end px-4 print:hidden">
        <PrintButton label={t("print")} color={color} />
      </div>
      <main className="mx-auto flex min-h-[297mm] max-w-[210mm] flex-col items-center bg-white px-[16mm] py-[18mm] text-center text-black shadow print:min-h-0 print:shadow-none">
        <div className="h-3 w-full rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
        {storefront.hasLogo ? <img src={`/api/v1/public/profiles/${storefront.handle}/logo`} alt="" className="mt-10 h-24 object-contain" /> : null}
        <h1 className="mt-8 text-balance text-5xl font-bold leading-tight tracking-tight" style={{ color }}>
          {storefront.name}
        </h1>
        {storefront.headline ? <p className="mt-4 text-balance text-2xl">{storefront.headline}</p> : null}
        <p className="mt-10 text-3xl font-semibold">{t("scan")}</p>
        <div className="mt-6 w-[110mm] max-w-full [&>svg]:h-auto [&>svg]:w-full" role="img" aria-label={t("qr", { business: storefront.name })} dangerouslySetInnerHTML={{ __html: qr }} />
        <p className="mt-6 text-2xl font-semibold">{link.replace(/^https?:\/\//, "")}</p>
        {storefront.whatsapp ? <p className="mt-6 text-2xl">{t("whatsapp", { phone: formatPhone(storefront.whatsapp) })}</p> : null}
        {storefront.hours ? <p className="mt-2 text-xl">{t("hours", { hours: storefront.hours })}</p> : null}
        <div className="flex-1" />
        <p className="mt-10 text-sm text-neutral-600">{t("footer")}</p>
      </main>
    </div>
  );
}
