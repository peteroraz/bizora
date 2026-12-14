/**
 * Pictures of any size, shrunk on the phone until they fit an upload (ADR-091).
 *
 * A phone photo is often 3–12 MB and 4,000 pixels or more a side. Sending it as it is would cost the trader data and
 * time on a slow network, and the server refuses it. So every picture is drawn smaller and saved as a JPEG, first at
 * good quality, then at lower quality, then smaller again, until it fits the size the server takes. Saving it again
 * also drops what the camera wrote into the file, such as where the photo was taken.
 */

export type FitOptions = {
  /** The longest side to start from, in pixels. */
  maxSide: number;
  /** The most bytes the saved picture may take. */
  maxBytes: number;
  /** Never shrink the longest side below this. Defaults to 480 pixels. */
  minSide?: number;
};

export type FittedPicture = { contentType: "image/jpeg"; dataBase64: string; bytes: number; width: number; height: number };

/** Why a picture could not be prepared: the phone cannot read this kind of picture, or it will not shrink enough. */
export type FitProblem = "unreadable" | "too_big";

const QUALITIES = [0.82, 0.7, 0.58] as const;

/** The sizes and qualities to try, best first: each quality at one size, then a quarter smaller, down to `minSide`. */
export function pictureAttempts(width: number, height: number, { maxSide, minSide = 480 }: Pick<FitOptions, "maxSide" | "minSide">) {
  const attempts: { side: number; quality: number }[] = [];
  let side = Math.max(1, Math.min(maxSide, Math.max(width, height)));
  for (;;) {
    for (const quality of QUALITIES) attempts.push({ side, quality });
    if (side <= minSide) break;
    side = Math.max(minSide, Math.round(side * 0.75));
  }
  return attempts;
}

/** The width and height for a longest side, keeping the picture's shape. */
export function fittedSize(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** Reads a picture with the browser: as a bitmap where it can, else through an image (some phones read more that way). */
async function decode(file: Blob): Promise<Decoded | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Try an image instead.
    }
  }
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("empty");
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** Shrinks a picture until it fits; a problem when the phone cannot read it or it will not shrink enough. */
export async function fitPicture(file: Blob, options: FitOptions): Promise<FittedPicture | { problem: FitProblem }> {
  const decoded = await decode(file);
  if (!decoded) return { problem: "unreadable" };
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return { problem: "unreadable" };
    let drawn = 0;
    for (const { side, quality } of pictureAttempts(decoded.width, decoded.height, options)) {
      if (side !== drawn) {
        const size = fittedSize(decoded.width, decoded.height, side);
        canvas.width = size.width;
        canvas.height = size.height;
        // JPEG has no see-through parts: those become white rather than black.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, size.width, size.height);
        context.drawImage(decoded.source, 0, 0, size.width, size.height);
        drawn = side;
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= options.maxBytes) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        return { contentType: "image/jpeg", dataBase64: toBase64(bytes), bytes: bytes.length, width: canvas.width, height: canvas.height };
      }
    }
    return { problem: "too_big" };
  } finally {
    decoded.close();
  }
}

/** Sizes used across Bukzora. Each stays under what the server takes for that picture. */
export const PICTURE_FITS = {
  /** Product and online welcome photos: the server takes 600 KB and 1,600 pixels a side. */
  photo: { maxSide: 1280, maxBytes: 560 * 1024 },
  /** Screenshots sent to Bukzora support: tall phone screens stay readable. The server takes 600 KB. */
  screenshot: { maxSide: 1600, maxBytes: 560 * 1024 },
  /** Photos and scans read by Bukzora AI: text stays readable at 2,000 pixels. */
  capture: { maxSide: 2000, maxBytes: 2.5 * 1024 * 1024, minSide: 1000 },
  /** Proof of a plan payment, in the admin portal: the server takes 1 MB. */
  proof: { maxSide: 2000, maxBytes: 900 * 1024, minSide: 800 },
} satisfies Record<string, FitOptions>;
