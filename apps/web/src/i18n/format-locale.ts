import { useLocale } from "next-intl";

/**
 * The locale for money, numbers and dates (ADR-101). Bukzora's Pidgin keeps them exactly as English (Nigeria) writes
 * them: Unicode's Pidgin dates ("Disẹ́mba", "Fraí") are not what traders read. Words still follow the chosen language.
 */
export function formatLocale(locale: string) {
  return locale === "pcm" ? "en-NG" : locale;
}

/** The app's language for formatting money, numbers and dates. */
export function useFormatLocale() {
  return formatLocale(useLocale());
}
