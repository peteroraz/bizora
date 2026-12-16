import { createParamDecorator, ExecutionContext, SetMetadata } from "@nestjs/common";
import type { SpaceKind, SpacePermission, SpaceRole, SpaceStatus } from "@bizora/contracts";

/** Who is working in which space, worked out by the server on every request (ADR-107). Never taken from the client. */
export type SpaceContext = {
  userId: string;
  spaceId: string;
  kind: SpaceKind;
  name: string;
  status: SpaceStatus;
  currency: string;
  timeZone: string;
  memberId: string;
  role: SpaceRole;
  permissions: readonly SpacePermission[];
  correlationId: string;
  ip: string | null;
  userAgent: string | null;
};

export const SPACE_CONTEXT_KEY = "spaceContext";
export const SPACE_PERMISSION_KEY = "spacePermission";

/** Every space route names the permission it needs. A route without one is refused, so none is left open by mistake. */
export const RequireSpacePermission = (permission: SpacePermission) => SetMetadata(SPACE_PERMISSION_KEY, permission);

export const CurrentSpace = createParamDecorator((_data: unknown, ctx: ExecutionContext): SpaceContext => {
  const request = ctx.switchToHttp().getRequest<{ [SPACE_CONTEXT_KEY]?: SpaceContext }>();
  const space = request[SPACE_CONTEXT_KEY];
  if (!space) throw new Error("Space context is missing");
  return space;
});
