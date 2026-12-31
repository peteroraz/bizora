import { headers } from "next/headers";
import { jsonLd } from "../lib/search-engines";

/** Structured data for search engines (ADR-139). Not run by the browser; carries the page's nonce all the same. */
export async function JsonLd({ data }: { data: unknown }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonLd(data) }} />;
}
