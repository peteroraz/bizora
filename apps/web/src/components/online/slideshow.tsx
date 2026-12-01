"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

/**
 * The welcome page's photos (ADR-079): swipe between them, or let them move on every few seconds. Stops moving on
 * its own once someone touches it, and never moves for people who asked their phone for less motion.
 */
export function Slideshow({ photos, name }: { photos: string[]; name: string }) {
  const t = useTranslations("storefront.welcome");
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const onScroll = () => setCurrent(Math.round(element.scrollLeft / Math.max(1, element.clientWidth)));
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (photos.length < 2 || touched || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      const element = track.current;
      if (!element || document.hidden) return;
      const next = (Math.round(element.scrollLeft / element.clientWidth) + 1) % photos.length;
      element.scrollTo({ left: next * element.clientWidth, behavior: "smooth" });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [photos.length, touched]);

  const go = (index: number) => {
    setTouched(true);
    track.current?.scrollTo({ left: index * track.current.clientWidth, behavior: "smooth" });
  };

  return (
    <div className="absolute inset-0" aria-roledescription={t("slideshow")} aria-label={t("photos", { business: name })}>
      <div ref={track} className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" onPointerDown={() => setTouched(true)}>
        {photos.map((src, index) => (
          <div key={src} className="relative h-full w-full shrink-0 snap-center" aria-hidden={index !== current}>
            <Image src={src} alt={t("photo", { n: index + 1, total: photos.length, business: name })} fill priority={index === 0} sizes="100vw" className="object-cover" />
          </div>
        ))}
      </div>
      {photos.length > 1 ? (
        <div className="absolute inset-x-0 top-4 flex justify-center gap-1.5">
          {photos.map((src, index) => (
            <button
              key={src}
              type="button"
              onClick={() => go(index)}
              aria-label={t("show", { n: index + 1, total: photos.length })}
              aria-current={index === current}
              className={`h-1.5 rounded-full bg-white shadow transition-all ${index === current ? "w-6 opacity-100" : "w-1.5 opacity-60"}`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
