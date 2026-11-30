import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Fonts for pictures drawn on the server (ADR-078). Noto Sans (SIL Open Font License, assets/fonts/OFL.txt) has ₦,
 * ₵ and the letters of Yoruba, Igbo and Hausa names. Kept in the repository, so drawing a picture never fetches a
 * font from another site.
 */
/**
 * The families pictures ask for, in order. Each subset has its own name: the renderer keeps one font per name and
 * weight, so the subsets would otherwise replace each other and ₦ would be lost.
 */
const NAMES = { latin: "Noto Sans", "latin-ext": "Noto Sans Ext", vietnamese: "Noto Sans Viet" } as const;
export const CARD_FONT = Object.values(NAMES).join(", ");

const FILES = [
  ["latin", 400],
  ["latin", 700],
  ["latin-ext", 400],
  ["latin-ext", 700],
  ["vietnamese", 400],
  ["vietnamese", 700],
] as const;

let loading: Promise<{ name: string; data: Buffer; weight: 400 | 700; style: "normal" }[]> | null = null;

export function cardFonts() {
  loading ??= Promise.all(
    FILES.map(async ([subset, weight]) => ({
      name: NAMES[subset],
      data: await readFile(join(process.cwd(), "assets/fonts", `noto-sans-${subset}-${weight}-normal.woff`)),
      weight,
      style: "normal" as const,
    })),
  ).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
