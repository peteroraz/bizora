"use client";

import { Button, buttonVariants, Dialog } from "@bizora/ui";
import { useTranslations } from "next-intl";

/** Instagram and TikTok: steps, the picture to download, and the link to copy (ADR-078). */
export default function SharePictureDialog({ network, cardBase, onCopy, onClose }: { network: "instagram" | "tiktok"; cardBase: string; onCopy: () => void; onClose: () => void }) {
  const t = useTranslations("share");
  const name = t(network);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())} title={t("pictureTitle", { network: name })} description={t("pictureLead", { network: name })}>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>{t(`steps.${network}1`)}</li>
        <li>{t(`steps.${network}2`)}</li>
        <li>{t(`steps.${network}3`)}</li>
      </ol>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <a className={buttonVariants({ variant: "primary", size: "sm" })} href={`${cardBase}/story?download=1&via=${network}`} download>
          {t("story")}
        </a>
        <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`${cardBase}/square?download=1&via=${network}`} download>
          {t("square")}
        </a>
        <Button type="button" variant="outline" size="sm" onClick={onCopy}>
          {t("copy")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
    </Dialog>
  );
}
