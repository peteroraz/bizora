import { GoogleAuth } from "google-auth-library";

/** Where original evidence files are kept (ADR-109). Objects are written once and never replaced. */
export type EvidenceStore = {
  readonly kind: "gcs" | "memory";
  /** Writes the object unless it already exists (same name means same bytes: the name holds the file's hash). */
  put(objectName: string, bytes: Buffer, contentType: string): Promise<void>;
  get(objectName: string): Promise<Buffer | null>;
};

export const EVIDENCE_STORE = Symbol("EVIDENCE_STORE");

function statusOf(error: unknown): number | undefined {
  const failure = error as { status?: number; code?: number | string; response?: { status?: number } };
  return failure.response?.status ?? failure.status ?? (typeof failure.code === "number" ? failure.code : undefined);
}

/**
 * The private Cloud Storage bucket, through its JSON API as the API's own service account (no keys). Uploads use
 * ifGenerationMatch=0, so an original can never be overwritten.
 */
export class GcsEvidenceStore implements EvidenceStore {
  readonly kind = "gcs" as const;
  private readonly auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/devstorage.read_write"] });

  constructor(private readonly bucket: string) {}

  async put(objectName: string, bytes: Buffer, contentType: string) {
    const client = await this.auth.getClient();
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(objectName)}`;
    try {
      await client.request({ url, method: "POST", data: bytes, headers: { "Content-Type": contentType } });
    } catch (error) {
      // 412: the object is already there, written by an earlier upload of the same file.
      if (statusOf(error) === 412) return;
      throw error;
    }
  }

  async get(objectName: string) {
    const client = await this.auth.getClient();
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(objectName)}?alt=media`;
    try {
      const response = await client.request<ArrayBuffer>({ url, method: "GET", responseType: "arraybuffer" });
      return Buffer.from(response.data);
    } catch (error) {
      if (statusOf(error) === 404) return null;
      throw error;
    }
  }
}

/** For tests and local work only (refused in production): files live as long as the process. */
export class MemoryEvidenceStore implements EvidenceStore {
  readonly kind = "memory" as const;
  private readonly objects = new Map<string, Buffer>();

  async put(objectName: string, bytes: Buffer) {
    if (!this.objects.has(objectName)) this.objects.set(objectName, Buffer.from(bytes));
  }

  async get(objectName: string) {
    const bytes = this.objects.get(objectName);
    return bytes ? Buffer.from(bytes) : null;
  }
}

/** The file's real kind, from its first bytes, whatever name or type the phone gave it. Null when not allowed. */
export function sniffEvidenceType(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif" | "application/pdf" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 5 && bytes.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (bytes.length >= 12 && bytes.toString("latin1", 4, 8) === "ftyp") {
    const brand = bytes.toString("latin1", 8, 12);
    if (["heic", "heix", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
  }
  return null;
}
