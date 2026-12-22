/**
 * Prepares photos, scans and voice notes for AI capture (ADR-018). Photos of any size are shrunk on the phone so they
 * upload quickly on slow networks and fit the server's limit; the text stays readable at 2000 pixels (ADR-091).
 */
import { CAPTURE_VOICE_BITS } from "@bizora/contracts";
import { fitPicture, PICTURE_FITS, toBase64 } from "@bizora/ui/picture";

function base64(buffer: ArrayBuffer) {
  return toBase64(new Uint8Array(buffer));
}

export async function fileToCapture(file: File): Promise<{ mimeType: string; data: string }> {
  if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name)) {
    const fitted = await fitPicture(file, PICTURE_FITS.capture).catch(() => null);
    if (fitted && "dataBase64" in fitted) return { mimeType: fitted.contentType, data: fitted.dataBase64 };
    // Not a picture this phone can draw; send it as it is and let the server say what it can read.
  }
  return { mimeType: audioType(file) ?? (file.type || "application/octet-stream"), data: base64(await file.arrayBuffer()) };
}

/** Voice notes from other apps: WhatsApp's .opus files often come with no type, iPhones send x-m4a (ADR-033). */
function audioType(file: File) {
  const type = file.type.split(";")[0] ?? "";
  if (type === "audio/opus" || type === "audio/x-opus+ogg") return "audio/ogg";
  if (type && type !== "application/octet-stream") return type;
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return ({ opus: "audio/ogg", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", wav: "audio/wav", amr: "audio/amr", webm: "audio/webm", "3gp": "audio/3gpp" } as Record<string, string>)[extension] ?? null;
}

/**
 * A product or online welcome photo (ADR-033, ADR-091): any size the phone can read, shrunk to at most 1280 pixels a
 * side and under 560 KB as a JPEG, so it uploads quickly and always fits the server's limit. Null when the phone
 * cannot read the picture.
 */
export async function photoToUpload(file: File): Promise<{ contentType: "image/jpeg"; dataBase64: string } | null> {
  return pictureUpload(file, PICTURE_FITS.photo);
}

/** A screenshot for Bukzora support: tall phone screens stay readable at 1600 pixels, under 560 KB. */
export async function screenshotToUpload(file: File): Promise<{ contentType: "image/jpeg"; dataBase64: string } | null> {
  return pictureUpload(file, PICTURE_FITS.screenshot);
}

async function pictureUpload(file: File, fit: (typeof PICTURE_FITS)[keyof typeof PICTURE_FITS]) {
  const fitted = await fitPicture(file, fit).catch(() => null);
  return fitted && "dataBase64" in fitted ? { contentType: fitted.contentType, dataBase64: fitted.dataBase64 } : null;
}

export async function blobToCapture(blob: Blob): Promise<{ mimeType: string; data: string }> {
  // Browsers add codec details ("audio/webm;codecs=opus"); the server wants the plain type.
  return { mimeType: (blob.type || "audio/webm").split(";")[0] as string, data: base64(await blob.arrayBuffer()) };
}

/**
 * How to record (ADR-119): one channel at a speech bit rate, so a 3-minute note is about 360 KB on Android (Opus)
 * and 540 KB on iPhones (AAC), and uploads quickly on a slow network. `type` is from recordingType().
 */
export const VOICE_INPUT: MediaStreamConstraints = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
export function recorderOptions(type: string): MediaRecorderOptions | undefined {
  if (!type) return undefined;
  return { mimeType: type, audioBitsPerSecond: type.includes("mp4") ? CAPTURE_VOICE_BITS.aac : CAPTURE_VOICE_BITS.opus };
}

/** The best recording format this browser supports: webm on Chrome and Android, mp4 on iPhone. */
export function recordingType() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}
