"use client";

import { useFormatLocale } from "@/i18n/format-locale";

import { Badge, Button, buttonVariants, Card, EmptyState, FormField, PageHeader, SafeForm, SubmitButton, Switch, useToast } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { formatCurrency } from "../../i18n/format";
import { api } from "../../lib/api";
import { usePlace } from "../../lib/access-context";
import { checkTypedPhone, PhoneInput } from "../phone-input";
import { SentenceInput } from "../typing";
import { failure, type OnlineOverview, type OwnerListing } from "./online-types";
import { HomePhotos } from "./home-photos";
import { PaymentAccountCard } from "./payment-account";
import { ShareRow } from "./share-row";

const ListingEditor = lazy(() => import("./listing-editor"));
const ItemPicker = lazy(() => import("./item-picker"));

/**
 * The owner's Bukzora Online screen (ADR-078): the switch, the link and how to share it, the items customers see and
 * how each shows, and the storefront's own details.
 */
export function OnlineScreen() {
  const t = useTranslations("online");
  const toast = useToast();
  const [data, setData] = useState<OnlineOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<OwnerListing | null>(null);
  const [picking, setPicking] = useState(false);
  const [origin, setOrigin] = useState("");

  const load = useCallback(async () => {
    const response = await api("/api/v1/online").catch(() => null);
    if (!response?.ok) return setFailed(true);
    setFailed(false);
    setData((await response.json()).data.online);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  async function saveSettings(body: Record<string, unknown>, done?: string) {
    setBusy(true);
    const response = await api("/api/v1/online/settings", { method: "PUT", body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      toast.push(await failure(response, t("errors.generic")), "danger");
      return false;
    }
    if (done) toast.push(done, "success");
    await load();
    return true;
  }

  if (failed && !data) return <EmptyState title={t("title")} description={t("errors.generic")} action={<Button onClick={() => void load()}>{t("details.save")}</Button>} />;
  if (!data) return <PageHeader title={t("title")} intro={t("lead")} />;

  const link = data.handle ? `${origin}/${data.handle}` : null;
  const takenDown = data.settings.takenDown;
  // ADR-103: a plan may show only a few items online at a time.
  const itemLimit = data.showLimits?.onlineItems ?? null;
  const onlineFull = itemLimit !== null && data.listings.filter((listing) => !listing.archived).length >= itemLimit;
  const tone = takenDown ? "danger" : data.live ? "success" : "neutral";
  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="online-screen">
      <PageHeader title={t("title")} intro={t("lead")} />

      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Badge tone={tone}>{takenDown ? t("status.takenDown") : data.live ? t("status.live") : t("status.offline")}</Badge>
          {data.live && link ? (
            <a href={link} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("status.open")}
            </a>
          ) : null}
        </div>
        {!data.handle ? (
          <div className="space-y-2">
            <p className="text-sm">{t("status.noHandle")}</p>
            <a href="/app/settings?tab=brand" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("status.noHandleAction")}
            </a>
          </div>
        ) : (
          <p className="text-sm text-muted">{data.live ? t("status.liveLine", { link: link ?? "" }) : t("status.offlineLine")}</p>
        )}
        {takenDown ? (
          <div className="rounded-control bg-danger-bg p-3 text-sm text-danger" role="alert">
            <p>{t("status.takenDownLine", { reason: takenDown.reason ?? "" })}</p>
            <p>{t("status.takenDownHelp")}</p>
          </div>
        ) : null}
        {data.planIncludesOnline === false ? (
          <div className="rounded-control bg-warning-bg p-3 text-sm text-warning" role="status" data-testid="online-plan-note">
            <p>{t("status.notOnPlan")}</p>
            <a href="/app/settings?tab=plan" className="font-medium underline underline-offset-2">
              {t("status.seePlan")}
            </a>
          </div>
        ) : null}
        {data.suspended ? <p className="text-sm text-danger">{t("status.suspended")}</p> : null}
        {data.otherBusinessOnline && !data.settings.published ? <p className="text-sm text-warning">{t("status.otherBusiness")}</p> : null}
        <div className="space-y-3">
          <Switch
            label={t("status.switch")}
            checked={data.settings.published}
            disabled={busy || !data.handle || ((Boolean(takenDown) || data.planIncludesOnline === false) && !data.settings.published)}
            onCheckedChange={(published) => void saveSettings({ published }, published ? t("status.published") : t("status.unpublished"))}
          />
          <div className="space-y-1">
            <Switch label={t("status.google")} checked={data.settings.showOnGoogle} disabled={busy} onCheckedChange={(showOnGoogle) => void saveSettings({ showOnGoogle }, showOnGoogle ? t("status.googleOn") : t("status.googleOff"))} />
            <p className="text-xs text-muted">{t("status.googleHint")}</p>
          </div>
          <div className="space-y-1">
            <Switch label={t("status.prices")} checked={data.settings.showPrices} disabled={busy} onCheckedChange={(showPrices) => void saveSettings({ showPrices }, showPrices ? t("status.pricesOn") : t("status.pricesOff"))} />
            <p className="text-xs text-muted">{t("status.pricesHint")}</p>
          </div>
        </div>
        {data.live && link ? <ShareRow url={link} title={data.name} cardBase={`/${data.handle}/card`} /> : null}
        {data.live && data.handle ? (
          <div className="space-y-1">
            <a href={`/${data.handle}/poster`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("status.poster")}
            </a>
            <p className="text-xs text-muted">{t("status.posterHint")}</p>
          </div>
        ) : null}
      </Card>

      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t("items.title")}</h2>
            <p className="text-sm text-muted">{t("items.count", { count: data.listings.length })}</p>
          </div>
          <Button onClick={() => setPicking(true)} disabled={onlineFull}>
            {t("items.add")}
          </Button>
        </div>
        {itemLimit !== null ? (
          <p className="text-sm text-muted" data-testid="online-items-plan">
            {onlineFull ? t("items.fullOnPlan", { limit: itemLimit, plan: data.showLimits?.plan ?? "" }) : t("items.onPlan", { limit: itemLimit, plan: data.showLimits?.plan ?? "" })}{" "}
            {onlineFull ? (
              <Link href="/app/settings?tab=plan" className="font-medium text-primary underline-offset-2 hover:underline">
                {t("items.seePlans")}
              </Link>
            ) : null}
          </p>
        ) : null}
        {data.listings.length === 0 ? (
          <EmptyState title={t("items.emptyTitle")} description={t("items.emptyBody")} />
        ) : (
          <ul className="divide-y divide-border" data-testid="online-listings">
            {data.listings.map((listing) => (
              <ListingRow key={listing.id} listing={listing} handle={data.handle} currency={data.currency} onOpen={() => setEditing(listing)} />
            ))}
          </ul>
        )}
      </Card>

      <HomePhotos photos={data.homePhotos} onChange={() => void load()} {...(data.showLimits ? { max: data.showLimits.homePhotos, plan: data.showLimits.plan } : {})} />

      <DetailsForm data={data} busy={busy} onSave={(body) => saveSettings(body, t("details.saved"))} />

      <PaymentAccountCard />

      <Suspense fallback={null}>
        {picking ? <ItemPicker currency={data.currency} onClose={() => setPicking(false)} onAdded={() => void load()} /> : null}
        {editing ? (
          <ListingEditor
            listing={editing}
            link={data.handle && data.live ? `/${data.handle}/p/${editing.slug}` : null}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
          />
        ) : null}
      </Suspense>
    </div>
  );
}

function ListingRow({ listing, handle, currency, onOpen }: { listing: OwnerListing; handle: string | null; currency: string; onOpen: () => void }) {
  const t = useTranslations("online.items");
  const shown = useTranslations("storefront.availability");
  const locale = useFormatLocale();
  const price =
    listing.priceMode === "hidden" ? t("hiddenPrice") : listing.priceMode === "request" || listing.priceMinor === null ? t("requestPrice") : formatCurrency(BigInt(listing.priceMinor), currency, locale);
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 py-3 text-left" aria-label={t("edit", { name: listing.name })} data-testid="online-listing">
        <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-control bg-sidebar">
          {listing.photo && listing.productId && handle ? (
            // The owner's own photo address, so it shows before the storefront is online.
            <img src={`/api/v1/products/${listing.productId}/photos/${listing.photo.id}?v=${listing.photo.v}`} alt="" className="h-full w-full object-cover" />
          ) : (
            <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-lg font-semibold text-muted">
              {listing.name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block truncate font-medium">{listing.name}</span>
          <span className="block text-sm tabular-nums text-muted">
            {price}
            {listing.availability ? <span className="ml-2">{shown(listing.availability)}</span> : null}
          </span>
          <span className="flex flex-wrap gap-1">
            {listing.featured ? <Badge tone="info">{t("featured")}</Badge> : null}
            {listing.isNew ? <Badge tone="info">{t("new")}</Badge> : null}
            {listing.promoActive ? <Badge tone="success">{listing.promoText}</Badge> : null}
            {listing.warnings.includes("archived") ? <Badge tone="danger">{t("archived")}</Badge> : null}
            {listing.hiddenByPlan ? <Badge tone="warning">{t("hiddenByPlan")}</Badge> : null}
            {listing.warnings.includes("no_price") ? <Badge tone="warning">{t("noPrice")}</Badge> : null}
            {listing.warnings.includes("no_photo") ? <Badge tone="warning">{t("noPhoto")}</Badge> : null}
          </span>
        </span>
      </button>
    </li>
  );
}

function DetailsForm({ data, busy, onSave }: { data: OnlineOverview; busy: boolean; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const t = useTranslations("online.details");
  const place = usePlace();
  const [headline, setHeadline] = useState(data.settings.headline ?? "");
  const [whatsapp, setWhatsapp] = useState(data.settings.whatsappE164 ?? "");
  const [hours, setHours] = useState(data.settings.hoursText ?? "");
  const [showPhone, setShowPhone] = useState(data.settings.showPhone);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    let whatsappE164: string | null = null;
    if (whatsapp.trim()) {
      const checked = await checkTypedPhone(whatsapp.trim(), place.country);
      if (!checked?.ok) return setPhoneError(t("phoneCheck"));
      whatsappE164 = checked.e164;
    }
    setPhoneError(null);
    await onSave({ headline: headline.trim() || null, whatsappE164, hoursText: hours.trim() || null, showPhone });
  }

  return (
    <Card className="p-4">
      <h2 className="mb-4 text-lg font-semibold">{t("title")}</h2>
      <SafeForm onSubmit={submit} className="space-y-4">
        <FormField id="online-headline" label={t("headline")} hint={t("headlineHint")}>
          <SentenceInput id="online-headline" maxLength={160} value={headline} onChange={(event) => setHeadline(event.target.value)} />
        </FormField>
        <FormField id="online-whatsapp" label={t("whatsapp")} hint={t("whatsappHint")} error={phoneError ?? undefined}>
          <PhoneInput id="online-whatsapp" country={place.country} value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} />
        </FormField>
        <FormField id="online-hours" label={t("hours")} hint={t("hoursHint")}>
          <SentenceInput id="online-hours" maxLength={280} value={hours} onChange={(event) => setHours(event.target.value)} />
        </FormField>
        <Switch label={t("showPhone")} checked={showPhone} onCheckedChange={setShowPhone} />
        <div>
          <SubmitButton pending={busy} pendingLabel={t("saving")}>
            {t("save")}
          </SubmitButton>
        </div>
      </SafeForm>
    </Card>
  );
}
