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
export const SPACE_PERMISSIONS = [
  "space.members.read",
  "space.members.manage",
  "space.evidence.read",
  "space.evidence.add",
  "space.confirmations.read",
  "space.confirmations.manage",
] as const;
export type SpacePermission = (typeof SPACE_PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<SpaceKind, Partial<Record<SpaceRole, readonly SpacePermission[]>>> = {
  book: {
    owner: ["space.members.read", "space.members.manage", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage"],
    editor: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage"],
    contributor: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage"],
    viewer: ["space.members.read", "space.evidence.read", "space.confirmations.read"],
    auditor: ["space.members.read", "space.evidence.read", "space.confirmations.read"],
  },
  group: {
    owner: ["space.members.read", "space.members.manage", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage"],
    chairman: ["space.members.read", "space.evidence.read", "space.confirmations.read"],
    treasurer: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage"],
    secretary: ["space.members.read"],
    collector: ["space.members.read", "space.evidence.read", "space.evidence.add"],
    auditor: ["space.members.read", "space.evidence.read", "space.confirmations.read"],
    // A plain member sees only their own records (document 1, section 1.4); evidence on them comes with CO10.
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

/** Products sold apart from business plans (ADR-108). */
export const SPACE_PRODUCTS = ["my_books", "cooperatives"] as const;
export type SpaceProduct = (typeof SPACE_PRODUCTS)[number];

/** The numbers a plan sets, per product. 0 means none allowed. */
export const SPACE_PLAN_LIMITS = {
  my_books: [
    "books",
    "records_per_day",
    "records_per_book_per_day",
    "receipt_scans_per_day",
    "voice_records_per_day",
    "confirmation_links_per_month",
    "people_per_shared_book",
    "storage_mb",
  ],
  cooperatives: ["members", "collectors", "receipt_scans_per_day", "statement_links_per_month", "storage_mb"],
} as const satisfies Record<SpaceProduct, readonly string[]>;
export type MyBooksLimit = (typeof SPACE_PLAN_LIMITS.my_books)[number];
export type CooperativesLimit = (typeof SPACE_PLAN_LIMITS.cooperatives)[number];

/** How long a price is for: My Books can sell by the month or the year; groups pay by the year (owner, 15 Dec 2026). */
export const SPACE_PLAN_MONTHS = { my_books: [1, 12], cooperatives: [12] } as const satisfies Record<SpaceProduct, readonly number[]>;

const limitNumber = z.coerce.number().int().min(0).max(1_000_000);

export function spacePlanLimitsSchema(product: SpaceProduct) {
  const keys = SPACE_PLAN_LIMITS[product];
  return z.object(Object.fromEntries(keys.map((key) => [key, limitNumber])) as Record<(typeof keys)[number], typeof limitNumber>).strict();
}

const reason = z.string().trim().min(3, "Say why, in a few words.").max(500);

export const spacePlanCreateSchema = z.object({
  code: z.string().regex(/^[a-z0-9_]{2,32}$/, "Use 2 to 32 small letters, numbers or _."),
  product: z.enum(SPACE_PRODUCTS),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  kind: z.enum(["free", "paid"]).default("paid"),
  limits: z.record(z.string(), limitNumber),
  reason,
});

export const spacePlanEditSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  limits: z.record(z.string(), limitNumber),
  isDefault: z.boolean().optional(),
  retired: z.boolean().optional(),
  reason,
});

export const spacePlanPricesSchema = z.object({
  currency: z.string().length(3).toUpperCase().default("NGN"),
  prices: z.array(z.object({ months: z.coerce.number().int(), priceMinor: z.string().regex(/^[1-9][0-9]{0,15}$/, "Enter a price.") })).max(2),
  reason,
});

/** The pilot switches for one person (ADR-108). Off unless staff turn them on. */
export const USER_FEATURES = ["my_books", "cooperatives"] as const;
export type UserFeature = (typeof USER_FEATURES)[number];

export const userFeatureChangeSchema = z.object({ feature: z.enum(USER_FEATURES), enabled: z.boolean(), reason });
export const userPlanChangeSchema = z.object({ planCode: z.string().regex(/^[a-z0-9_]{2,32}$/).nullable(), reason });

/** Evidence files (ADR-109): originals kept unchanged, up to 10 MB, of these kinds only (checked from the file's bytes). */
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

/**
 * What Bukzora reads from a transfer receipt (ADR-109). Each field comes back with how sure the reading is:
 * "sure", "check" (shown as "Please check") or "missing" (left empty: never guessed).
 */
export const RECEIPT_FIELDS = [
  "amount",
  "currency",
  "date",
  "time",
  "direction",
  "status",
  "senderName",
  "senderBank",
  "senderAccount",
  "recipientName",
  "recipientBank",
  "recipientAccount",
  "reference",
  "narration",
] as const;
export type ReceiptField = (typeof RECEIPT_FIELDS)[number];
export type ReceiptConfidence = "sure" | "check" | "missing";
/** amount is in minor units as a string; accounts keep only their last 4 digits ("••••6789"). */
export type ReceiptReading = Record<ReceiptField, { value: string | null; confidence: ReceiptConfidence }>;

/**
 * Confirmation links (ADR-111): the person who received money answers by link, with no account. Never "verified" or
 * "proof of payment": the answer is the recipient's acknowledgement.
 */
export const CONFIRMATION_ANSWERS = ["received", "not_received", "different_amount", "other"] as const;
export type ConfirmationAnswer = (typeof CONFIRMATION_ANSWERS)[number];
export const CONFIRMATION_DEFAULT_DAYS = 7;
export const CONFIRMATION_MAX_DAYS = 30;

/** What the recipient sees, frozen when the link is made. No account numbers, ever. */
export type ConfirmationSnapshot = {
  senderName: string;
  recipientLabel: string;
  amountMinor: string;
  currency: string;
  occurredOn: string;
  referenceLast4: string | null;
  bank: string | null;
};

export const confirmationTokenSchema = z.object({ token: z.string().min(20).max(100) });

export const confirmationAnswerSchema = z
  .object({
    token: z.string().min(20).max(100),
    nonce: z.string().min(20).max(100),
    answer: z.enum(CONFIRMATION_ANSWERS),
    /** What they say they got, when it is a different amount: digits and an optional decimal point. */
    amount: z.string().trim().max(24).optional(),
    note: z.string().trim().max(500).optional(),
    typedName: z.string().trim().max(120).optional(),
    ticked: z.boolean().optional(),
    device: z
      .object({
        screen: z.string().max(20).optional(),
        timeZone: z.string().max(64).optional(),
        language: z.string().max(35).optional(),
      })
      .default({}),
    location: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100_000) })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.answer === "received" || value.answer === "different_amount") {
      if (!value.typedName || value.typedName.length < 2) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["typedName"], message: "Type your name." });
      if (value.ticked !== true) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ticked"], message: "Tick the box to confirm." });
    }
    if (value.answer === "different_amount" && !value.amount) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["amount"], message: "Say how much you received." });
    if (value.answer === "other" && !value.note) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["note"], message: "Say what is wrong." });
  });

export const linkReportSchema = z.object({
  token: z.string().min(20).max(100),
  reason: z.string().trim().min(3, "Say what is wrong, in a few words.").max(500),
});
