import { z } from "zod";

/**
 * Spaces (ADR-107): a personal book or a group. Each has its own people, roles and records, separate from every
 * business. A person reaches a space only through an active membership, checked by the server on every request.
 */
export const SPACE_KINDS = ["book", "group"] as const;
export type SpaceKind = (typeof SPACE_KINDS)[number];

export const SPACE_STATUSES = ["active", "archived", "closed"] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];

/** Roles a signed-in person can hold in a book (My Books). */
export const BOOK_ROLES = ["owner", "editor", "contributor", "viewer", "auditor"] as const;
/** Roles a signed-in person can hold in a group (Cooperatives). Group members without accounts are not space members. */
export const GROUP_ROLES = ["owner", "chairman", "treasurer", "secretary", "collector", "auditor", "member"] as const;
export type BookRole = (typeof BOOK_ROLES)[number];
export type GroupRole = (typeof GROUP_ROLES)[number];
export type SpaceRole = BookRole | GroupRole;

export function rolesFor(kind: SpaceKind): readonly SpaceRole[] {
  return kind === "book" ? BOOK_ROLES : GROUP_ROLES;
}

/** Roles that can be given by an invite link. Ownership is never handed over by a link. Group members join through their own claim links. */
export function invitableRoles(kind: SpaceKind): readonly SpaceRole[] {
  return rolesFor(kind).filter((role) => role !== "owner" && role !== "member");
}

/**
 * Permission codes for spaces. Each later module adds its own (book.*, coop.*). The server checks them on every
 * route; screens only hide what the server would refuse.
 */
export const SPACE_PERMISSIONS = ["space.members.read", "space.members.manage"] as const;
export type SpacePermission = (typeof SPACE_PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<SpaceKind, Partial<Record<SpaceRole, readonly SpacePermission[]>>> = {
  book: {
    owner: ["space.members.read", "space.members.manage"],
    editor: ["space.members.read"],
    contributor: ["space.members.read"],
    viewer: ["space.members.read"],
    auditor: ["space.members.read"],
  },
  group: {
    owner: ["space.members.read", "space.members.manage"],
    chairman: ["space.members.read"],
    treasurer: ["space.members.read"],
    secretary: ["space.members.read"],
    collector: ["space.members.read"],
    auditor: ["space.members.read"],
    // A plain member sees only their own records (document 1, section 1.4).
    member: [],
  },
};

export function spacePermissionsFor(kind: SpaceKind, role: string): readonly SpacePermission[] {
  return ROLE_PERMISSIONS[kind][role as SpaceRole] ?? [];
}

/** How long an invite link to a space works, unless it is used or cancelled first. */
export const SPACE_INVITE_DAYS = 7;

export const spaceInviteRequestSchema = z.object({
  role: z.string().min(1).max(24),
  /** If given, only someone signed in with this email can accept. */
  email: z.string().email().max(320).optional(),
});

export const spaceInviteTokenSchema = z.object({
  token: z.string().min(20).max(100),
});

export const spaceMemberChangeSchema = z.object({
  role: z.string().min(1).max(24),
});
