import { describe, expect, it } from "vitest";
import { fittedSize, PICTURE_FITS, pictureAttempts, toBase64 } from "./picture";

describe("pictures shrunk on the phone (ADR-091)", () => {
  it("starts at the largest allowed side, lowers the quality, then shrinks by a quarter down to the smallest side", () => {
    const attempts = pictureAttempts(4032, 3024, { maxSide: 1280, minSide: 480 });
    expect(attempts.slice(0, 4)).toEqual([
      { side: 1280, quality: 0.82 },
      { side: 1280, quality: 0.7 },
      { side: 1280, quality: 0.58 },
      { side: 960, quality: 0.82 },
    ]);
    expect([...new Set(attempts.map((attempt) => attempt.side))]).toEqual([1280, 960, 720, 540, 480]);
    expect(attempts.at(-1)).toEqual({ side: 480, quality: 0.58 });
  });

  it("never makes a small picture larger", () => {
    expect([...new Set(pictureAttempts(300, 200, { maxSide: 1280 }).map((attempt) => attempt.side))]).toEqual([300]);
    expect(fittedSize(300, 200, 1280)).toEqual({ width: 300, height: 200 });
  });

  it("keeps the picture's shape", () => {
    expect(fittedSize(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
    expect(fittedSize(1080, 2400, 1600)).toEqual({ width: 720, height: 1600 });
  });

  it("stays under what the server takes for each picture", () => {
    expect(PICTURE_FITS.photo.maxBytes).toBeLessThan(600 * 1024);
    expect(PICTURE_FITS.photo.maxSide).toBeLessThanOrEqual(1600);
    expect(PICTURE_FITS.screenshot.maxBytes).toBeLessThan(600 * 1024);
    expect(PICTURE_FITS.capture.maxBytes).toBeLessThan(8 * 1024 * 1024);
    expect(PICTURE_FITS.proof.maxBytes).toBeLessThan(1024 * 1024);
  });

  it("writes base64 in pieces, so large pictures do not overflow the call stack", () => {
    const bytes = new Uint8Array(200_000).fill(65);
    // 3 bytes "AAA" are "QUFB" in base64.
    expect(toBase64(bytes.subarray(0, 199_998))).toBe("QUFB".repeat(66_666));
  });
});
