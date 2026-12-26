import localFont from "next/font/local";

/**
 * Geist Mono, only for the few codes shown in it (serial numbers, staff logins). Not preloaded: it would download on
 * every screen, at the same time as the screen's own code, and slow the first paint on a slow network. It loads when a
 * screen shows text in it, with a system monospace font until then. Same file and settings as geist/font/mono.
 */
export const GeistMono = localFont({
  src: "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  preload: false,
  display: "swap",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Roboto Mono", "Menlo", "Monaco", "Liberation Mono", "DejaVu Sans Mono", "Courier New", "monospace"],
  weight: "100 900",
});
