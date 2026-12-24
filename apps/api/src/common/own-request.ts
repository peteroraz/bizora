import { ApiError } from "./errors.js";
import type { TenantContext } from "./tenant-context.js";

/**
 * Nobody approves what they asked for themselves (ADR-126). The owner is the one exception: in a business of one, they
 * are the only person who could approve anything, and nobody stands above them.
 */
export function assertNotOwnRequest(tenant: Pick<TenantContext, "userId" | "role">, requestedBy: string | null | undefined) {
  if (!requestedBy || requestedBy !== tenant.userId || tenant.role === "OWNER") return;
  throw new ApiError("OWN_REQUEST", "Someone else must approve what you asked for: the owner, or another manager who can approve.", 403);
}
