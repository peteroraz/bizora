import { createHash, createHmac, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "@bizora/config/env";
import {
  CONFIRMATION_DEFAULT_DAYS,
  CONFIRMATION_MAX_DAYS,
  confirmationAnswerSchema,
  confirmationTokenSchema,
  linkReportSchema,
  parseAmount,
  type ConfirmationSnapshot,
} from "@bizora/contracts";
import { sha256Hex } from "@bizora/auth";
import { and, count, desc, eq, gt, ne } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import { newId } from "../../common/ids.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { confirmationAnswers, confirmationDevices, confirmationRequests, evidenceFiles, linkReports, users } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";
import { plainText } from "../evidence/clean-receipt.js";
import { EvidenceService } from "../evidence/evidence.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { AccountNotificationsService } from "../spaces/account-notifications.service.js";
import { SpaceDb } from "../spaces/space-db.js";
import { SpaceEntitlementsService } from "../spaces/space-entitlements.service.js";
import { SpacesService } from "../spaces/spaces.service.js";

type RequestRow = typeof confirmationRequests.$inferSelect;
type AnswerRow = typeof confirmationAnswers.$inferSelect;
type DeviceRow = typeof confirmationDevices.$inferSelect;

/** What the server sees of the visitor, besides what the page sends. */
export type Visitor = {
  ip: string | null;
  userAgent: string | null;
  acceptLanguage: string | null;
  clientHints: Record<string, string>;
  seenBeforeId: string | null;
  signedInUserId: string | null;
};

/** The same canonical text for the same snapshot, so its hash is stable. */
export function snapshotHash(snapshot: ConfirmationSnapshot) {
  const keys = Object.keys(snapshot).sort() as (keyof ConfirmationSnapshot)[];
  return createHash("sha256").update(JSON.stringify(keys.map((key) => [key, snapshot[key]]))).digest("hex");
}

/** Shown with the last part hidden: 102.89.34.x, or the first three groups of an IPv6 address. */
export function maskIp(ip: string | null) {
  if (!ip) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip.replace(/^::ffff:/, ""));
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.x`;
  const groups = ip.split(":").filter(Boolean);
  return groups.length >= 3 ? `${groups.slice(0, 3).join(":")}::x` : "hidden";
}

const gone = {
  expired: () => new ApiError("LINK_EXPIRED", "This link has expired. Ask the sender for a new one.", 410),
  revoked: () => new ApiError("LINK_REVOKED", "The sender cancelled this link.", 410),
  frozen: () => new ApiError("LINK_REVOKED", "This link was reported and is closed.", 410),
  answered: () => new ApiError("LINK_ANSWERED", "This link was already answered.", 410),
};

/**
 * Confirmation links (ADR-111). A link holds only a random token; its hash, and exactly what the recipient will see,
 * are kept. The recipient answers once, with no account; what they saw, when, and the device they answered from are
 * recorded openly with the answer. Wording everywhere: "acknowledged by the recipient", never "verified".
 */
@Injectable()
export class ConfirmationsService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(SpacesService) private readonly spaces: SpacesService,
    @Inject(SpaceEntitlementsService) private readonly entitlements: SpaceEntitlementsService,
    @Inject(AccountNotificationsService) private readonly notifications: AccountNotificationsService,
    @Inject(EvidenceService) private readonly evidence: EvidenceService,
  ) {}

  /**
   * Makes a link for a record. Called by the record's own module (My Books MB4, group payouts CO7), which knows the
   * amount and date; counts one of the person's confirmation links this month.
   */
  async create(
    space: SpaceContext,
    input: {
      entityType: string;
      entityId: string;
      recipientLabel: string;
      amountMinor: bigint;
      occurredOn: string;
      reference?: string | null;
      bank?: string | null;
      evidenceId?: string | null;
      expiresInDays?: number;
    },
  ) {
    if (input.amountMinor <= 0n) throw new ApiError("VALIDATION_FAILED", "The amount must be more than nothing.", 400);
    const days = Math.trunc(input.expiresInDays ?? CONFIRMATION_DEFAULT_DAYS);
    if (days < 1 || days > CONFIRMATION_MAX_DAYS) throw new ApiError("VALIDATION_FAILED", `A link can work for 1 to ${CONFIRMATION_MAX_DAYS} days.`, 400);
    const recipientLabel = plainText(input.recipientLabel, 120);
    if (recipientLabel.length < 2) throw new ApiError("VALIDATION_FAILED", "Who is it for? Type their name.", 400, [{ field: "recipientLabel", message: "Type their name." }]);
    if (space.kind === "book") {
      const plan = await this.entitlements.myBooksPlan(space.userId);
      await this.entitlements.consumeDaily({ scope: "user", scopeId: space.userId, counter: "confirmation_links_per_month", limit: plan.limits.confirmation_links_per_month, timeZone: space.timeZone, period: "month" });
    }
    const [sender] = await this.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, space.userId)).limit(1);
    const reference = input.reference ? input.reference.replace(/[^A-Za-z0-9]/g, "") : "";
    // Only what the recipient needs to recognise the payment: no account numbers, ever.
    const snapshot: ConfirmationSnapshot = {
      senderName: plainText(sender?.displayName ?? "", 120),
      recipientLabel,
      amountMinor: input.amountMinor.toString(),
      currency: space.currency,
      occurredOn: input.occurredOn,
      referenceLast4: reference.length >= 4 ? reference.slice(-4) : null,
      bank: input.bank ? plainText(input.bank, 60) || null : null,
    };
    const token = randomBytes(32).toString("base64url");
    const id = newId();
    const expiresAt = new Date(Date.now() + days * 86_400_000);
    await this.spaceDb.run(space.spaceId, async (tx) => {
      if (input.evidenceId) {
        const [file] = await tx.select({ id: evidenceFiles.id }).from(evidenceFiles).where(and(eq(evidenceFiles.id, input.evidenceId), eq(evidenceFiles.spaceId, space.spaceId))).limit(1);
        if (!file) throw new ApiError("NOT_FOUND", "That receipt was not found here.", 404);
      }
      await tx.insert(confirmationRequests).values({
        id,
        spaceId: space.spaceId,
        entityType: input.entityType,
        entityId: input.entityId,
        tokenHash: sha256Hex(token),
        snapshot,
        snapshotSha256: snapshotHash(snapshot),
        evidenceId: input.evidenceId ?? null,
        expiresAt,
        createdByUserId: space.userId,
      });
    });
    await this.spaces.record(space, space.spaceId, "space.confirmation.created", "confirmation_request", id, { entityType: input.entityType, entityId: input.entityId, days });
    return { id, token, expiresAt: expiresAt.toISOString(), snapshot };
  }

  async revoke(space: SpaceContext, requestId: string) {
    const changed = await this.spaceDb.run(space.spaceId, (tx) =>
      tx
        .update(confirmationRequests)
        .set({ status: "revoked", revokedAt: new Date() })
        .where(and(eq(confirmationRequests.id, requestId), eq(confirmationRequests.spaceId, space.spaceId), eq(confirmationRequests.status, "pending")))
        .returning({ id: confirmationRequests.id }),
    );
    if (changed.length === 0) throw new ApiError("NOT_FOUND", "That link was not found, or it can no longer be cancelled.", 404);
    await this.spaces.record(space, space.spaceId, "space.confirmation.revoked", "confirmation_request", requestId);
    return { id: requestId, status: "revoked" as const };
  }

  /** The links for one record, newest first, with their answers. */
  async list(space: SpaceContext, entityType: string, entityId: string) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await tx
        .select()
        .from(confirmationRequests)
        .leftJoin(confirmationAnswers, eq(confirmationAnswers.requestId, confirmationRequests.id))
        .where(and(eq(confirmationRequests.spaceId, space.spaceId), eq(confirmationRequests.entityType, entityType), eq(confirmationRequests.entityId, entityId)))
        .orderBy(desc(confirmationRequests.createdAt));
      return { items: rows.map((row) => this.view(row.confirmation_requests, row.confirmation_answers, null)) };
    });
  }

  /** One link with its answer and the device it came from, for the printable acknowledgement. */
  async detail(space: SpaceContext, requestId: string) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const [row] = await tx
        .select()
        .from(confirmationRequests)
        .leftJoin(confirmationAnswers, eq(confirmationAnswers.requestId, confirmationRequests.id))
        .leftJoin(confirmationDevices, eq(confirmationDevices.answerId, confirmationAnswers.id))
        .where(and(eq(confirmationRequests.id, requestId), eq(confirmationRequests.spaceId, space.spaceId)))
        .limit(1);
      if (!row) throw new ApiError("NOT_FOUND", "That link was not found here.", 404);
      return { confirmation: this.view(row.confirmation_requests, row.confirmation_answers, row.confirmation_devices) };
    });
  }

  /**
   * What the recipient sees. The one path into a link without signing in: found only by the token's hash, as the
   * tables' owner (ADR-107 lists it), and it returns nothing but the frozen snapshot and the state.
   */
  async peek(raw: unknown) {
    const { token } = confirmationTokenSchema.parse(raw ?? {});
    const request = await this.byToken(token);
    const [answer] = await this.db.select().from(confirmationAnswers).where(eq(confirmationAnswers.requestId, request.id)).limit(1);
    return {
      state: this.state(request),
      snapshot: request.snapshot as ConfirmationSnapshot,
      expiresAt: request.expiresAt.toISOString(),
      // Proves the answer comes from a page that read this link (no other site can read this reply).
      nonce: this.nonce(request.tokenHash),
      // The sender ticked "show my receipt" (ADR-117); shown only while the link is pending or answered.
      hasReceipt: Boolean(request.evidenceId) && (this.state(request) === "pending" || this.state(request) === "answered"),
      answer: answer ? { answer: answer.answer, answeredAt: answer.answeredAt.toISOString() } : null,
    };
  }

  async answer(raw: unknown, visitor: Visitor) {
    const input = confirmationAnswerSchema.parse(raw ?? {});
    const request = await this.byToken(input.token);
    const state = this.state(request);
    if (state !== "pending") throw gone[state]();
    if (input.nonce !== this.nonce(request.tokenHash)) throw new ApiError("FORBIDDEN", "Open the link again, then answer.", 403);
    const snapshot = request.snapshot as ConfirmationSnapshot;
    let amountMinor: bigint | null = null;
    if (input.answer === "different_amount") {
      amountMinor = parseAmount(input.amount ?? "", snapshot.currency);
      if (amountMinor === null || amountMinor <= 0n) throw new ApiError("VALIDATION_FAILED", "Say how much you received, like 20000 or 20,000.", 400, [{ field: "amount", message: "Enter an amount." }]);
    }
    const answerId = newId();
    await this.db.transaction(async (tx) => {
      // One answer per link: the first to arrive wins, even if two are sent at once.
      const taken = await tx
        .update(confirmationRequests)
        .set({ status: "answered" })
        .where(and(eq(confirmationRequests.id, request.id), eq(confirmationRequests.status, "pending")))
        .returning({ id: confirmationRequests.id });
      if (taken.length === 0) throw gone.answered();
      await tx.insert(confirmationAnswers).values({
        id: answerId,
        requestId: request.id,
        spaceId: request.spaceId,
        answer: input.answer,
        amountMinor,
        note: input.note ? plainText(input.note, 500) || null : null,
        typedName: input.typedName ? plainText(input.typedName, 120) || null : null,
        snapshotSha256: request.snapshotSha256,
        signedInUserId: visitor.signedInUserId,
        evidenceLevel: visitor.signedInUserId ? "signed_in" : "link",
      });
      await tx.insert(confirmationDevices).values({
        answerId,
        spaceId: request.spaceId,
        ip: visitor.ip?.slice(0, 45) ?? null,
        ipArea: null,
        userAgent: visitor.userAgent?.slice(0, 512) ?? null,
        clientHints: Object.keys(visitor.clientHints).length ? visitor.clientHints : null,
        language: (input.device.language ?? visitor.acceptLanguage ?? "").slice(0, 120) || null,
        timeZone: input.device.timeZone?.slice(0, 64) ?? null,
        screen: input.device.screen?.slice(0, 20) ?? null,
        seenBeforeId: visitor.seenBeforeId,
        gpsLat: input.location ? input.location.lat.toFixed(6) : null,
        gpsLng: input.location ? input.location.lng.toFixed(6) : null,
        gpsAccuracyM: input.location ? Math.round(input.location.accuracyM) : null,
      });
      // The sender hears the answer at once, in the same save (ADR-112).
      await this.notifications.notify(tx, {
        userIds: [request.createdByUserId],
        spaceId: request.spaceId,
        kind: "confirmation.answered",
        actorName: (input.typedName ? plainText(input.typedName, 120) : "") || snapshot.recipientLabel,
        data: { answer: input.answer, requestId: request.id, entityType: request.entityType, entityId: request.entityId },
      });
    });
    await this.spaces.record({ userId: visitor.signedInUserId, correlationId: "confirmation", ip: visitor.ip, userAgent: visitor.userAgent }, request.spaceId, "space.confirmation.answered", "confirmation_answer", answerId, {
      answer: input.answer,
      byLink: !visitor.signedInUserId,
    });
    return { answer: input.answer, answeredAt: new Date().toISOString() };
  }

  /** The receipt the sender chose to show, for a link that is pending or answered. Nothing else of the space. */
  async receipt(raw: unknown) {
    const { token } = confirmationTokenSchema.parse(raw ?? {});
    const request = await this.byToken(token);
    const state = this.state(request);
    if (!request.evidenceId || (state !== "pending" && state !== "answered")) throw new ApiError("NOT_FOUND", "This link has no receipt to show.", 404);
    return this.evidence.sharedFile(request.spaceId, request.evidenceId);
  }

  /** Cancels a record's links still waiting for an answer: the record changed, or a new link replaces them. */
  async cancelPending(tx: DbExecutor, space: SpaceContext, entityType: string, entityId: string, exceptId?: string) {
    return tx
      .update(confirmationRequests)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(
        and(
          eq(confirmationRequests.spaceId, space.spaceId),
          eq(confirmationRequests.entityType, entityType),
          eq(confirmationRequests.entityId, entityId),
          eq(confirmationRequests.status, "pending"),
          ...(exceptId ? [ne(confirmationRequests.id, exceptId)] : []),
        ),
      )
      .returning({ id: confirmationRequests.id });
  }

  /** Every link in a space for one kind of record, newest first; only those waiting for an answer when asked. */
  async listAll(space: SpaceContext, entityType: string, onlyWaiting: boolean) {
    return this.spaceDb.run(space.spaceId, async (tx) => {
      const rows = await tx
        .select()
        .from(confirmationRequests)
        .leftJoin(confirmationAnswers, eq(confirmationAnswers.requestId, confirmationRequests.id))
        .where(
          and(
            eq(confirmationRequests.spaceId, space.spaceId),
            eq(confirmationRequests.entityType, entityType),
            ...(onlyWaiting ? [eq(confirmationRequests.status, "pending"), gt(confirmationRequests.expiresAt, new Date())] : []),
          ),
        )
        .orderBy(desc(confirmationRequests.createdAt))
        .limit(200);
      return { items: rows.map((row) => this.view(row.confirmation_requests, row.confirmation_answers, null)) };
    });
  }

  /** Report this link: it is closed at once and Bukzora staff look at it. */
  async report(raw: unknown, ip: string | null) {
    const input = linkReportSchema.parse(raw ?? {});
    const request = await this.byToken(input.token);
    await this.db.transaction(async (tx) => {
      await tx.insert(linkReports).values({ id: newId(), linkKind: "confirmation", linkId: request.id, reason: plainText(input.reason, 500), ip: ip?.slice(0, 45) ?? null });
      await tx.update(confirmationRequests).set({ status: "frozen", frozenAt: new Date() }).where(and(eq(confirmationRequests.id, request.id), eq(confirmationRequests.status, "pending")));
    });
    return { reported: true };
  }

  /** How many answers have come from this browser before, to show on an acknowledgement. */
  async seenCount(seenBeforeId: string) {
    const [row] = await this.db.select({ n: count() }).from(confirmationDevices).where(eq(confirmationDevices.seenBeforeId, seenBeforeId));
    return Number(row?.n ?? 0);
  }

  private async byToken(token: string) {
    const [request] = await this.db.select().from(confirmationRequests).where(eq(confirmationRequests.tokenHash, sha256Hex(token))).limit(1);
    if (!request) throw new ApiError("NOT_FOUND", "This link was not found. Check you have the whole link.", 404);
    return request;
  }

  private state(request: RequestRow): "pending" | "answered" | "revoked" | "frozen" | "expired" {
    if (request.status === "pending" && request.expiresAt.getTime() <= Date.now()) return "expired";
    return request.status;
  }

  private nonce(tokenHash: string) {
    return createHmac("sha256", this.env.JWT_SECRET).update(`confirmation:${tokenHash}`).digest("base64url");
  }

  private view(request: RequestRow, answer: AnswerRow | null, device: DeviceRow | null) {
    return {
      id: request.id,
      entityType: request.entityType,
      entityId: request.entityId,
      state: this.state(request),
      snapshot: request.snapshot as ConfirmationSnapshot,
      snapshotSha256: request.snapshotSha256,
      evidenceId: request.evidenceId,
      expiresAt: request.expiresAt.toISOString(),
      createdAt: request.createdAt.toISOString(),
      answer: answer
        ? {
            answer: answer.answer,
            amountMinor: answer.amountMinor?.toString() ?? null,
            note: answer.note,
            typedName: answer.typedName,
            evidenceLevel: answer.evidenceLevel,
            answeredAt: answer.answeredAt.toISOString(),
            // The answer was to exactly what the link showed.
            matchesSnapshot: answer.snapshotSha256 === request.snapshotSha256,
          }
        : null,
      device: device
        ? {
            ip: maskIp(device.ip),
            area: device.ipArea,
            userAgent: device.userAgent,
            clientHints: device.clientHints,
            language: device.language,
            timeZone: device.timeZone,
            screen: device.screen,
            seenBefore: Boolean(device.seenBeforeId),
            location: device.gpsLat && device.gpsLng ? { lat: device.gpsLat, lng: device.gpsLng, accuracyM: device.gpsAccuracyM } : null,
          }
        : null,
    };
  }
}
