import { formatLocale } from "@/i18n/format-locale";
import type { PublicOnlineItem } from "@bizora/contracts";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { photoSrc } from "../../lib/storefront";
import { AddToList } from "./add-to-list";
import { endsText, priceText, searchText, unitText } from "./item-text";

const DOT: Record<string, string> = { in_stock: "bg-success", low: "bg-warning", out: "bg-danger", contact: "bg-muted" };

/**
 * One item on a storefront: its photo, name, price and stock in words; photo and name open the item's page. With an
 * order list (ADR-079), an Add button puts it on the customer's list. `strip` cards have a fixed width, for rows
 * that scroll sideways on the welcome page.
 */
export async function ItemCard({
  handle,
  item,
  currency,
  color,
  today,
  wide,
  strip,
  listable,
}: {
  handle: string;
  item: PublicOnlineItem;
  currency: string;
  color: string;
  today: string;
  wide?: boolean;
  strip?: boolean;
  listable?: boolean;
}) {
  const t = await getTranslations("storefront");
  const locale = formatLocale(await getLocale());
  const price = priceText(item, currency, locale, t);
  const unit = unitText(item, t);
  const ends = endsText(item.promoEnds, today, t);
  const photo = item.photos[0];
  const href = `/${handle}/p/${item.slug}`;
  return (
    <div
      className={`group ${wide ? "col-span-2 sm:col-span-1" : ""} ${strip ? "w-40 shrink-0 snap-start sm:w-48" : ""}`}
      data-testid="storefront-item"
      data-item=""
      data-search={searchText(item)}
      data-group={item.category?.trim() ?? ""}
    >
      <a href={href} className="block" tabIndex={-1} aria-hidden="true">
        <div className={`relative overflow-hidden rounded-card bg-[color-mix(in_srgb,var(--brand)_10%,var(--card))] ${wide ? "aspect-[2/1] sm:aspect-square" : "aspect-square"}`} style={{ ["--brand" as string]: color }}>
          {photo ? (
            <Image src={photoSrc(handle, photo)} alt="" fill sizes={wide ? "(min-width: 640px) 256px, 100vw" : strip ? "192px" : "(min-width: 640px) 256px, 50vw"} className="object-cover transition duration-300 group-hover:scale-[1.02]" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center text-5xl font-semibold" style={{ color }}>
              {item.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          {item.isNew || item.promo ? (
            <span className="absolute left-2 top-2 flex flex-wrap gap-1">
              {item.isNew ? <span className="rounded-pill bg-card px-2 py-0.5 text-xs font-semibold text-fg shadow-xs">{t("new")}</span> : null}
              {item.promo ? (
                <span className="rounded-pill px-2 py-0.5 text-xs font-semibold text-white shadow-xs" style={{ backgroundColor: color }}>
                  {item.promo}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      </a>
      <div className="mt-2 space-y-0.5 px-0.5">
        <a href={href} className="line-clamp-2 text-sm font-medium leading-snug hover:underline">
          {item.name}
        </a>
        {price ? (
          <p className="text-base font-semibold tabular-nums">
            {price}
            {unit ? <span className="ml-1 text-xs font-normal text-muted">{unit}</span> : null}
          </p>
        ) : null}
        {ends ? <p className="text-xs font-medium" style={{ color }}>{ends}</p> : null}
        {item.kind === "service" ? <p className="text-xs text-muted">{t("service")}</p> : null}
        {item.availability ? (
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${DOT[item.availability]}`} />
            {t(`availability.${item.availability}`)}
          </p>
        ) : null}
        {listable && item.availability !== "out" ? (
          <AddToList handle={handle} item={{ slug: item.slug, name: item.name, priceMinor: item.priceMode === "price" ? item.priceMinor : null, unit: item.unit }} color={color} compact />
        ) : null}
      </div>
    </div>
  );
}
