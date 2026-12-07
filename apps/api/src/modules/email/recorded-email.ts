import { lt, sql } from "drizzle-orm";
import { meter } from "../../common/meter.js";
import type { Logger } from "pino";
import { newId } from "../../common/ids.js";
import type { AppDatabase } from "../../db/database.js";
import { emailDeliveries } from "../../db/schema.js";
import type { EmailPort, EmailSent, OutboundEmail } from "./email.port.js";

/** How long support can see which emails went out (ADR-086). */
export const EMAIL_DAYS = 90;

/**
 * Notes each email sent or tried, for support (ADR-086): to whom, what kind, whether the provider took it, and its id
 * there. Never the content. The note is written after sending and never awaited, so it cannot hold up or fail a send,
 * and cannot wait on a transaction the send happens inside.
 */
export class RecordedEmail implements EmailPort {
  constructor(
    private readonly inner: EmailPort,
    private readonly db: AppDatabase,
    private readonly logger: Pick<Logger, "warn">,
    private readonly random = Math.random,
  ) {}

  /** The adapter underneath, for tests that read what was sent. */
  get delivered() {
    return (this.inner as { delivered?: OutboundEmail[] }).delivered ?? [];
  }

  async send(message: OutboundEmail): Promise<EmailSent> {
    try {
      const sent = await this.inner.send(message);
      meter({ activity: "email", detail: message.kind ?? "other" });
      this.note(message, sent && sent.logged ? "logged" : "sent", sent ? (sent.providerId ?? null) : null);
      return sent;
    } catch (error) {
      this.note(message, "failed", null);
      throw error;
    }
  }

  private note(message: OutboundEmail, status: "sent" | "failed" | "logged", providerId: string | null) {
    void this.db
      .insert(emailDeliveries)
      .values({
        id: newId(),
        toAddress: message.to.slice(0, 320),
        kind: (message.kind ?? "other").slice(0, 30),
        subject: message.subject.slice(0, 200),
        status,
        providerId,
        correlationId: message.correlationId?.slice(0, 80) ?? null,
      })
      .then(async () => {
        if (this.random() < 0.005) await this.db.delete(emailDeliveries).where(lt(emailDeliveries.createdAt, sql`now() - make_interval(days => ${EMAIL_DAYS})`));
      })
      .catch((error: unknown) => this.logger.warn({ err: error instanceof Error ? error.message : String(error) }, "email not noted for support"));
  }
}
