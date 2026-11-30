"use client";

import { ONLINE_AVAILABILITY_MODES, ONLINE_PRICE_MODES, type OnlineAvailabilityMode, type OnlinePriceMode } from "@bizora/contracts";
import { Button, buttonVariants, FormField, Input, SafeForm, Select, Sheet, SubmitButton, Switch, Textarea, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { failure, type OwnerListing } from "./online-types";

/** How one item shows on the storefront: words, group, price, stock, featured, new and a promotion (ADR-078). */
export default function ListingEditor({ listing, link, onClose, onSaved }: { listing: OwnerListing; link: string | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("online.editor");
  const errors = useTranslations("online.errors");
  const toast = useToast();
  const [description, setDescription] = useState(listing.description ?? "");
  const [category, setCategory] = useState(listing.category ?? "");
  const [priceMode, setPriceMode] = useState<OnlinePriceMode>(listing.priceMode);
  const [availabilityMode, setAvailabilityMode] = useState<OnlineAvailabilityMode>(listing.availabilityMode);
  const [featured, setFeatured] = useState(listing.featured);
  const [newUntil, setNewUntil] = useState(listing.newUntil ?? "");
  const [promoText, setPromoText] = useState(listing.promoText ?? "");
  const [promoFrom, setPromoFrom] = useState(listing.promoFrom ?? "");
  const [promoTo, setPromoTo] = useState(listing.promoTo ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    const body = {
      description: description.trim() || null,
      category: category.trim() || null,
      priceMode,
      availabilityMode,
      featured,
      newUntil: newUntil || null,
      promoText: promoText.trim() || null,
      promoFrom: promoFrom || null,
      promoTo: promoTo || null,
    };
    const response = await api(`/api/v1/online/listings/${listing.id}`, { method: "PATCH", body: JSON.stringify(body) }).catch(() => null);
    setPending(false);
    if (!response?.ok) return setError(await failure(response, errors("generic")));
    toast.push(t("saved"), "success");
    onSaved();
  }

  async function remove() {
    setPending(true);
    const response = await api(`/api/v1/online/listings/${listing.id}`, { method: "DELETE" }).catch(() => null);
    setPending(false);
    if (!response?.ok) return setError(await failure(response, errors("generic")));
    toast.push(t("removed", { name: listing.name }), "success");
    onSaved();
  }

  const countsStock = listing.kind === "product";
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())} title={listing.name}>
      <SafeForm onSubmit={save} className="space-y-4">
        <FormField id="listing-description" label={t("description")} hint={t("descriptionHint")}>
          <Textarea id="listing-description" maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
        </FormField>
        <FormField id="listing-category" label={t("category")} hint={t("categoryHint")}>
          <Input id="listing-category" maxLength={60} value={category} onChange={(event) => setCategory(event.target.value)} />
        </FormField>
        <FormField id="listing-price" label={t("price")}>
          <Select id="listing-price" value={priceMode} onChange={(event) => setPriceMode(event.target.value as OnlinePriceMode)}>
            {ONLINE_PRICE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(`priceModes.${mode}`)}
              </option>
            ))}
          </Select>
        </FormField>
        {listing.kind !== "service" ? (
          <FormField id="listing-availability" label={t("availability")} hint={t("availabilityHint")}>
            <Select id="listing-availability" value={availabilityMode} disabled={!countsStock} onChange={(event) => setAvailabilityMode(event.target.value as OnlineAvailabilityMode)}>
              {ONLINE_AVAILABILITY_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`availabilityModes.${mode}`)}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        <Switch label={t("featured")} checked={featured} onCheckedChange={setFeatured} />
        <FormField id="listing-new" label={t("newUntil")}>
          <Input id="listing-new" type="date" value={newUntil} onChange={(event) => setNewUntil(event.target.value)} />
        </FormField>
        <FormField id="listing-promo" label={t("promoText")} hint={t("promoTextHint")}>
          <Input id="listing-promo" maxLength={60} value={promoText} onChange={(event) => setPromoText(event.target.value)} />
        </FormField>
        {promoText.trim() ? (
          <div className="grid grid-cols-2 gap-3">
            <FormField id="listing-promo-from" label={t("promoFrom")}>
              <Input id="listing-promo-from" type="date" value={promoFrom} onChange={(event) => setPromoFrom(event.target.value)} />
            </FormField>
            <FormField id="listing-promo-to" label={t("promoTo")}>
              <Input id="listing-promo-to" type="date" value={promoTo} min={promoFrom || undefined} onChange={(event) => setPromoTo(event.target.value)} />
            </FormField>
          </div>
        ) : null}
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <SubmitButton pending={pending} pendingLabel={t("saving")}>
            {t("save")}
          </SubmitButton>
          {link ? (
            <a href={link} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
              {t("open")}
            </a>
          ) : null}
        </div>
        <Button type="button" variant="ghost" className="text-danger" disabled={pending} onClick={() => void remove()}>
          {t("remove")}
        </Button>
      </SafeForm>
    </Sheet>
  );
}
