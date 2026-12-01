"use client";

import { Dialog, FormField, Input, Textarea } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

/**
 * A customer's enquiry (ADR-080): name and phone needed; where they are and their message optional; agreement to
 * be contacted. Sent to the business only. The "website" box is hidden from people: robots fill it in.
 */
export default function EnquiryForm({ handle, business, item, color, onClose }: { handle: string; business: string; item?: { slug: string; name: string }; color: string; onClose: () => void }) {
  const t = useTranslations("storefront.enquiry");
  const opened = useRef(Date.now());
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    setPhoneError(null);
    const via = new URLSearchParams(window.location.search).get("via");
    const body = {
      name: String(data.get("name") ?? ""),
      phone: String(data.get("phone") ?? ""),
      location: String(data.get("location") ?? ""),
      comment: String(data.get("comment") ?? ""),
      consent: data.get("consent") === "on",
      website: String(data.get("website") ?? ""),
      openedMs: Math.min(86_400_000, Date.now() - opened.current),
      ...(item ? { item: item.slug } : {}),
      ...(via && ["whatsapp", "facebook", "instagram", "tiktok", "linkedin", "copy", "more"].includes(via) ? { via } : {}),
    };
    const response = await fetch(`/api/v1/public/storefronts/${handle}/enquiries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setPending(false);
    if (response?.ok) return setSent(true);
    const payload = response ? await response.json().catch(() => null) : null;
    const fields = (payload?.error?.fieldErrors ?? []) as { field?: string; message: string }[];
    const phoneProblem = fields.find((field) => field.field === "phone");
    // The server's own words: for the phone under its box, anything else under the form.
    if (phoneProblem) setPhoneError(phoneProblem.message);
    else setError(fields[0]?.message ?? payload?.error?.message ?? t("failed"));
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} title={item ? t("titleItem", { item: item.name }) : t("title", { business })} description={t("lead", { business })}>
      {sent ? (
        <div className="space-y-4" role="status" data-testid="enquiry-sent">
          <p className="text-base">{t("sent", { business })}</p>
          <button type="button" onClick={onClose} className="inline-flex h-11 items-center rounded-control px-5 font-medium text-white" style={{ backgroundColor: color }}>
            {t("close")}
          </button>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="space-y-4" data-testid="enquiry-form">
          <FormField id="enquiry-name" label={t("name")}>
            <Input id="enquiry-name" name="name" required maxLength={120} autoComplete="name" />
          </FormField>
          <FormField id="enquiry-phone" label={t("phone")} hint={t("phoneHint")} error={phoneError ?? undefined}>
            <Input id="enquiry-phone" name="phone" type="tel" inputMode="tel" required maxLength={30} autoComplete="tel" />
          </FormField>
          <FormField id="enquiry-location" label={t("location")} hint={t("locationHint")}>
            <Input id="enquiry-location" name="location" maxLength={200} autoComplete="address-level2" />
          </FormField>
          <FormField id="enquiry-comment" label={t("comment")}>
            <Textarea id="enquiry-comment" name="comment" maxLength={1000} rows={3} />
          </FormField>
          {/* People never see this box; robots fill it in. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label htmlFor="enquiry-website">{t("robot")}</label>
            <input id="enquiry-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consent" required className="mt-1" />
            <span>{t("consent", { business })}</span>
          </label>
          {error ? (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={pending} className="flex h-12 w-full items-center justify-center rounded-control font-semibold text-white disabled:opacity-70" style={{ backgroundColor: color }}>
            {pending ? t("sending") : t("send")}
          </button>
        </form>
      )}
    </Dialog>
  );
}
