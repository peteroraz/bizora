"use client";

import { ONLINE_HOME_PHOTO_MAX } from "@bizora/contracts";
import { Button, buttonVariants, Card, useToast } from "@bizora/ui";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { api } from "../../lib/api";
import { photoToUpload } from "../../lib/capture-client";
import { failure } from "./online-types";

/**
 * The welcome page's photos (ADR-079): up to 6 (fewer on some plans, ADR-103), shrunk on the phone before sending, shown in this order. The first
 * one is what visitors see first.
 */
export function HomePhotos({ photos, onChange, max = ONLINE_HOME_PHOTO_MAX, plan = "" }: { photos: { id: string; v: string }[]; onChange: () => void; max?: number; plan?: string }) {
  const t = useTranslations("online.home");
  const errors = useTranslations("online.errors");
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const full = photos.length >= max;
  const planLimited = max < ONLINE_HOME_PHOTO_MAX;

  async function send(path: string, init: RequestInit) {
    const response = await api(path, init).catch(() => null);
    if (!response?.ok) toast.push(await failure(response, errors("generic")), "danger");
    return Boolean(response?.ok);
  }

  async function add(files: FileList | null) {
    setBusy(true);
    for (const file of [...(files ?? [])].slice(0, Math.max(0, max - photos.length))) {
      const photo = await photoToUpload(file);
      if (!photo) {
        toast.push(t("unreadable"), "danger");
        continue;
      }
      if (!(await send("/api/v1/online/home-photos", { method: "POST", body: JSON.stringify(photo) }))) break;
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    onChange();
  }

  return (
    <Card className="space-y-4 p-4" data-testid="online-home-photos">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          <p className="text-sm text-muted">{t("lead", { max })}</p>
        </div>
        <p className="text-sm text-muted">{t("count", { count: photos.length, max })}</p>
      </div>
      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => (
            <li key={photo.id} className="space-y-2">
              <img src={`/api/v1/online/home-photos/${photo.id}?v=${photo.v}`} alt={t("photo", { n: index + 1 })} className={`aspect-[4/3] w-full rounded-control border border-border object-cover${index >= max ? " opacity-50" : ""}`} loading="lazy" />
              {index >= max ? <p className="text-xs text-muted">{t("notShown")}</p> : null}
              <div className="flex flex-wrap gap-1">
                {index === 0 ? (
                  <span className="inline-flex h-8 items-center px-2 text-xs font-medium text-muted">{t("isFirst")}</span>
                ) : (
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => (await send(`/api/v1/online/home-photos/${photo.id}/first`, { method: "POST" })) && onChange()}>
                    {t("first")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`${t("remove")}: ${t("photo", { n: index + 1 })}`}
                  onClick={async () => {
                    if (await send(`/api/v1/online/home-photos/${photo.id}`, { method: "DELETE" })) {
                      toast.push(t("removed"), "success");
                      onChange();
                    }
                  }}
                >
                  {t("remove")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {full && planLimited ? (
        <p className="text-sm text-muted" data-testid="home-photos-plan">
          {photos.length > max ? t("overPlan", { max, plan }) : t("fullOnPlan", { max, plan, most: ONLINE_HOME_PHOTO_MAX })}{" "}
          <Link href="/app/settings?tab=plan" className="font-medium text-primary underline-offset-2 hover:underline">
            {t("seePlans")}
          </Link>
        </p>
      ) : full ? (
        <p className="text-sm text-muted">{t("full", { max })}</p>
      ) : (
        <label className="inline-flex">
          <input ref={input} type="file" accept="image/*" multiple className="sr-only" disabled={busy} onChange={(event) => void add(event.target.files)} data-testid="home-photo-input" />
          <span className={`${buttonVariants({ variant: "primary", size: "sm" })} cursor-pointer`} aria-disabled={busy}>
            {busy ? t("adding") : t("add")}
          </span>
        </label>
      )}
    </Card>
  );
}
