import { createECDH } from "node:crypto";
import { meter } from "../../common/meter.js";
import type { Logger } from "pino";
import { sendNotification } from "web-push";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** sent: the push service took it. gone: the phone turned alerts off or the browser was removed; forget it. */
export type PushResult = "sent" | "gone" | "failed";

/** Sends phone alerts (ADR-083). Only the public key is ever shown, so browsers can subscribe. */
export interface PushSender {
  readonly publicKey: string | null;
  send(target: PushTarget, payload: string): Promise<PushResult>;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");

/** The VAPID key pair from the 32-byte private key. Throws when the bytes are not a valid P-256 key. */
export function vapidKeys(privateKey: string) {
  const bytes = Buffer.from(privateKey.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (bytes.length !== 32) throw new Error("VAPID_PRIVATE_KEY must be 32 bytes");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(bytes);
  return { publicKey: base64url(ecdh.getPublicKey()), privateKey: base64url(bytes) };
}

/** Browsers' push services want a contact for the sender: the site's own https address, or a mailto: otherwise. */
export function vapidSubject(origin: string) {
  return origin.startsWith("https://") ? origin : "mailto:alerts@bizora.invalid";
}

export class WebPushSender implements PushSender {
  readonly publicKey: string;
  private readonly privateKey: string;

  constructor(
    key: string,
    private readonly subject: string,
    private readonly logger: Logger,
  ) {
    const keys = vapidKeys(key);
    this.publicKey = keys.publicKey;
    this.privateKey = keys.privateKey;
  }

  async send(target: PushTarget, payload: string): Promise<PushResult> {
    try {
      await sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
        vapidDetails: { subject: this.subject, publicKey: this.publicKey, privateKey: this.privateKey },
        // An alert older than half a day is no use; the in-app list still has it.
        TTL: 12 * 60 * 60,
        urgency: "high",
        timeout: 4000,
      });
      meter({ activity: "push", detail: "alert" });
      return "sent";
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return "gone";
      // Never the endpoint: it works like a password for that phone.
      this.logger.warn({ status: status ?? null, host: new URL(target.endpoint).hostname }, "phone alert not sent");
      return "failed";
    }
  }
}

/** Used in tests: keeps what would have been sent. Endpoints in `gone` answer as if the phone turned alerts off. */
export class RecordingPushSender implements PushSender {
  readonly publicKey: string;
  readonly delivered: Array<{ endpoint: string; payload: Record<string, unknown> }> = [];
  readonly gone = new Set<string>();

  constructor(key: string) {
    this.publicKey = vapidKeys(key).publicKey;
  }

  async send(target: PushTarget, payload: string): Promise<PushResult> {
    if (this.gone.has(target.endpoint)) return "gone";
    this.delivered.push({ endpoint: target.endpoint, payload: JSON.parse(payload) as Record<string, unknown> });
    return "sent";
  }
}

/** No key set: phone alerts are off and the app does not offer them. */
export class NoPushSender implements PushSender {
  readonly publicKey = null;
  async send(): Promise<PushResult> {
    return "failed";
  }
}
