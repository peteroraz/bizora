"use client";

import { useTranslations } from "next-intl";
import { lazy, Suspense, useState } from "react";

const EnquiryForm = lazy(() => import("./enquiry-form"));

/** Opens the enquiry form (ADR-080). The form itself loads only when someone taps. */
export function EnquiryButton({ handle, business, item, color, wide }: { handle: string; business: string; item?: { slug: string; name: string }; color: string; wide?: boolean }) {
  const t = useTranslations("storefront.enquiry");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex h-11 items-center justify-center rounded-control border-2 px-5 font-medium ${wide ? "w-full" : ""}`}
        style={{ borderColor: color, color }}
        data-testid="enquiry-open"
      >
        {item ? t("openItem") : t("open")}
      </button>
      {open ? (
        <Suspense fallback={null}>
          <EnquiryForm handle={handle} business={business} item={item} color={color} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
