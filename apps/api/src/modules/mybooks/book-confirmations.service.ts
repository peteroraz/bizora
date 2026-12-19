import { Inject, Injectable } from "@nestjs/common";
import { bookConfirmationSchema } from "@bizora/contracts";
import { ApiError } from "../../common/errors.js";
import { ConfirmationsService } from "../confirmations/confirmations.service.js";
import type { SpaceContext } from "../spaces/space-context.js";
import { SpaceDb } from "../spaces/space-db.js";
import { dayIn } from "../spaces/space-entitlements.service.js";
import { spaceNotFound } from "../spaces/space.guard.js";
import { BookEntriesService } from "./book-entries.service.js";

const ENTITY = "book_entry";

/**
 * Request confirmation on a Money Out record (ADR-117): a link the recipient opens to say whether they received it.
 * The link itself, its answer and its evidence are ADR-111's; this ties them to a record.
 */
@Injectable()
export class BookConfirmationsService {
  constructor(
    @Inject(SpaceDb) private readonly spaceDb: SpaceDb,
    @Inject(BookEntriesService) private readonly entries: BookEntriesService,
    @Inject(ConfirmationsService) private readonly confirmations: ConfirmationsService,
  ) {}

  async request(space: SpaceContext, entryId: string, raw: unknown) {
    if (space.kind !== "book") throw spaceNotFound();
    if (space.status !== "active") throw new ApiError("BOOK_ARCHIVED", "This book is archived. Bring it back to send links.", 409);
    const input = bookConfirmationSchema.parse(raw ?? {});
    const { entry } = await this.entries.get(space, entryId);
    if (entry.kind !== "out") throw new ApiError("VALIDATION_FAILED", "Confirmation can be asked for money you sent or paid (Money out).", 400);
    if (entry.state !== "live") throw new ApiError("VALIDATION_FAILED", "This record was corrected, removed or moved. Ask on the record that stands now.", 400);
    const receipt = input.showReceipt ? entry.receipts[0] : undefined;
    if (input.showReceipt && !receipt) throw new ApiError("VALIDATION_FAILED", "This record has no receipt to show.", 400, [{ field: "showReceipt", message: "No receipt." }]);

    const made = await this.confirmations.create(space, {
      entityType: ENTITY,
      entityId: entry.id,
      recipientLabel: input.recipientLabel,
      amountMinor: BigInt(entry.amountMinor),
      occurredOn: dayIn(space.timeZone, new Date(entry.occurredAt)),
      reference: entry.reference,
      evidenceId: receipt?.id ?? null,
      expiresInDays: input.expiresInDays,
    });
    // One live link per record: a new link replaces one still waiting, so two answers can never disagree.
    await this.spaceDb.run(space.spaceId, (tx) => this.confirmations.cancelPending(tx, space, ENTITY, entry.id, made.id));
    return { confirmation: { id: made.id, expiresAt: made.expiresAt, snapshot: made.snapshot, showsReceipt: Boolean(receipt) }, token: made.token };
  }

  /** The book's links, newest first: all of them, or only those still waiting for an answer. */
  async list(space: SpaceContext, waiting: boolean) {
    if (space.kind !== "book") throw spaceNotFound();
    return this.confirmations.listAll(space, ENTITY, waiting);
  }
}
