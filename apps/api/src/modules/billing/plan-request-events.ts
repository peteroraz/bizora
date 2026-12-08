import { newId } from "../../common/ids.js";
import type { DbExecutor } from "../../db/database.js";
import { planRequestEvents } from "../../db/schema.js";

/** Every step of an upgrade request (ADR-097), as it reads on the timeline. */
export const PLAN_REQUEST_ACTIONS = [
  "requested",
  "opened",
  "offer_sent",
  "terms_accepted",
  "payment_sent",
  "new_offer_asked",
  "sent_back",
  "evidence_viewed",
  "payment_recorded",
  "upgrade_confirmed",
  "upgrade_rejected",
  "cancelled",
  "closed",
] as const;
export type PlanRequestAction = (typeof PLAN_REQUEST_ACTIONS)[number];

export type PlanRequestActor = { kind: "owner"; membershipId: string | null; name: string } | { kind: "staff"; staffId: string; name: string };

export async function planRequestEvent(
  tx: DbExecutor,
  request: { id: string; tenantId: string },
  actor: PlanRequestActor,
  action: PlanRequestAction,
  details: { reason?: string | null; data?: Record<string, unknown> } = {},
) {
  await tx.insert(planRequestEvents).values({
    id: newId(),
    requestId: request.id,
    tenantId: request.tenantId,
    action,
    actorKind: actor.kind,
    actorStaffId: actor.kind === "staff" ? actor.staffId : null,
    actorMembershipId: actor.kind === "owner" ? actor.membershipId : null,
    actorName: actor.name.slice(0, 160),
    reason: details.reason ?? null,
    data: details.data ?? null,
  });
}
