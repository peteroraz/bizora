"use client";

import type { ShareNetwork } from "@bizora/contracts";
import { buttonVariants, useToast } from "@bizora/ui";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useEffect, useState } from "react";

const SharePictureDialog = lazy(() => import("./share-picture-dialog"));

/** The link with where it was shared, for counting later (ADR-078). No cookies, no third-party scripts. */
export function viaLink(url: string, network: ShareNetwork) {
  const address = new URL(url);
  address.searchParams.set("via", network);
  return address.toString();
}

/**
 * Share a storefront or an item (ADR-078). WhatsApp, Facebook and LinkedIn open their own share pages; Instagram
 * and TikTok cannot be posted to from a website, so they get a picture to download and the link to copy.
 */
export function ShareRow({ url, title, cardBase, label }: { url: string; title: string; cardBase: string; label?: string }) {
  const t = useTranslations("share");
  const toast = useToast();
  const [picture, setPicture] = useState<"instagram" | "tiktok" | null>(null);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);

  const copy = async (network: ShareNetwork = "copy") => {
    try {
      await navigator.clipboard.writeText(viaLink(url, network));
      toast.push(t("copied"), "success");
    } catch {
      toast.push(t("copyFailed"), "danger");
    }
  };
  const open = (href: string) => window.open(href, "_blank", "noopener,noreferrer");
  const button = buttonVariants({ variant: "outline", size: "sm" });
  return (
    <div className="space-y-2" data-testid="share-row">
      <p className="text-sm font-medium">{label ?? t("title")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => open(`https://wa.me/?text=${encodeURIComponent(t("message", { name: title, link: viaLink(url, "whatsapp") }))}`)}>
          {t("whatsapp")}
        </button>
        <button type="button" className={button} onClick={() => open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(viaLink(url, "facebook"))}`)}>
          {t("facebook")}
        </button>
        <button type="button" className={button} onClick={() => setPicture("instagram")}>
          {t("instagram")}
        </button>
        <button type="button" className={button} onClick={() => setPicture("tiktok")}>
          {t("tiktok")}
        </button>
        <button type="button" className={button} onClick={() => open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(viaLink(url, "linkedin"))}`)}>
          {t("linkedin")}
        </button>
        <button type="button" className={button} onClick={() => void copy()}>
          {t("copy")}
        </button>
        {canShare ? (
          <button type="button" className={button} onClick={() => void navigator.share({ title, url: viaLink(url, "more") }).catch(() => undefined)}>
            {t("more")}
          </button>
        ) : null}
      </div>
      {picture ? (
        <Suspense fallback={null}>
          <SharePictureDialog network={picture} cardBase={cardBase} onCopy={() => void copy(picture)} onClose={() => setPicture(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
