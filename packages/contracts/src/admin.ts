import { z } from "zod";

/**
 * The Admin portal (ADR-037): Bukzora's own staff, never business users. Each role grants a set of abilities;
 * a person may hold several roles. Super admins manage staff; nobody can remove the last super admin.
 */
export const ADMIN_ROLES = ["super_admin", "support", "operations", "finance", "viewer", "auditor"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_ABILITIES = {
  /** Find businesses and see their account details (never their sales or money). */
  "businesses.read": ["super_admin", "support", "operations", "finance", "viewer", "auditor"],
  /** Find people and see their sign-in details. */
  "people.read": ["super_admin", "support", "operations", "finance", "viewer", "auditor"],
  /** Resend invitations and verification emails, sign someone out everywhere. */
  "support.act": ["super_admin", "support", "operations"],
  /** Open the read-only support view of a business's records (ADR-039): sales, stock, customers, money. */
  "records.read": ["super_admin", "support"],
  /** Change a business's limits: shops, staff, shop phones, photo and voice reads a day (ADR-039). */
  "limits.manage": ["super_admin", "operations"],
  /** Stop a lost or stolen shop phone. */
  "devices.stop": ["super_admin", "support", "operations"],
  /** Read what Bukzora staff did. */
  "audit.read": ["super_admin", "operations", "auditor"],
  /** Add, change and remove Bukzora staff. */
  "staff.manage": ["super_admin"],
  /** Send a business a message in the app, to its owners, managers or everyone (ADR-102). */
  "business.message": ["super_admin", "support", "operations"],
  /** Suspend a business: it can no longer record anything; the owner can only read and download (ADR-071). */
  "business.suspend": ["super_admin", "operations"],
  /** Lift a suspension. For fraud or security, a different person from the one who suspended (ADR-071). */
  "business.reinstate": ["super_admin", "operations"],
  /** Take a Bukzora Online storefront offline when it breaks the rules, or put it back. The business keeps selling (ADR-078). */
  "storefront.take_down": ["super_admin", "support", "operations"],
  /** See the plans Bukzora sells (ADR-087). */
  "plans.read": ["super_admin", "support", "operations", "finance", "viewer", "auditor"],
  /** Create and change plans, their numbers, features and prices (ADR-087). */
  "plans.manage": ["super_admin", "finance"],
  /** See a business's subscriptions and payments (ADR-087). */
  "billing.read": ["super_admin", "finance", "auditor"],
  /** Record and void payments; switch plans on, give free time, end a plan (ADR-087). */
  "billing.manage": ["super_admin", "finance"],
  /** ADR-097: see the timeline of an upgrade request: who opened it, sent the offer, recorded the payment and switched the plan on. */
  "upgrades.audit": ["super_admin", "auditor"],
  /** ADR-097: read one's own notifications in the Admin portal. Every staff member. */
  "inbox.read": ["super_admin", "support", "operations", "finance", "viewer", "auditor"],
  /** ADR-097: change Bukzora's payment conditions and refund policy for plans (each change a new version). */
  "terms.manage": ["super_admin"],
  /** Read support cases, reports, notes and tags (ADR-085). */
  "cases.read": ["super_admin", "support", "operations", "viewer"],
  /** Open, assign and close cases, write notes and replies, tag businesses, see report screenshots (ADR-085). */
  "cases.act": ["super_admin", "support", "operations"],
  /** See what running Bukzora costs: Google's bill, other services, and each business's activity (ADR-093). */
  "costs.read": ["super_admin", "finance", "operations"],
  /** Change the prices that activity is costed at, and the fixed monthly costs (ADR-093). */
  "costs.manage": ["super_admin", "finance"],
} as const satisfies Record<string, readonly AdminRole[]>;
export type AdminAbility = keyof typeof ADMIN_ABILITIES;

export function adminCan(roles: readonly string[], ability: AdminAbility): boolean {
  const allowed = ADMIN_ABILITIES[ability] as readonly string[];
  return roles.some((role) => allowed.includes(role));
}

export function adminAbilities(roles: readonly string[]): AdminAbility[] {
  return (Object.keys(ADMIN_ABILITIES) as AdminAbility[]).filter((ability) => adminCan(roles, ability));
}

export const adminRoleSchema = z.enum(ADMIN_ROLES);

/** Every support action needs a short reason, kept in both audit logs. */
export const adminReasonSchema = z.object({
  reason: z.string().trim().min(5, "Say why, in a few words.").max(500),
});

export const adminStaffAddSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  name: z.string().trim().min(1).max(160),
  roles: z.array(adminRoleSchema).min(1).max(ADMIN_ROLES.length),
});

export const adminStaffRolesSchema = z.object({
  roles: z.array(adminRoleSchema).min(1).max(ADMIN_ROLES.length),
  reason: adminReasonSchema.shape.reason,
});

export const adminSearchSchema = z.object({
  q: z.string().trim().max(120).default(""),
});

/** How long a support view stays open (ADR-039). */
export const SUPPORT_VIEW_MINUTES = 60;

/** Per-business limits; a missing value means the plan's own. */
export const adminLimitsSchema = z.object({
  max_branches: z.number().int().min(1).max(1000).nullable(),
  max_staff: z.number().int().min(0).max(10000).nullable(),
  max_devices: z.number().int().min(0).max(10000).nullable(),
  ai_monthly_credits: z.number().int().min(0).max(10_000_000).nullable(),
  reason: adminReasonSchema.shape.reason,
});

export const ADMIN_LIMITS = ["max_branches", "max_staff", "max_devices", "ai_monthly_credits"] as const;
export type AdminLimit = (typeof ADMIN_LIMITS)[number];

export type AdminStaffAddInput = z.infer<typeof adminStaffAddSchema>;

/** Why Bukzora suspended a business (ADR-071). The owner sees the category; the note stays with Bukzora staff. */
export const HOLD_REASONS = ["fraud", "security", "abuse", "terms", "ownership", "regulatory", "payment_dispute", "other"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];
/** Reasons serious enough that the person who suspended cannot also lift the suspension. */
export const TWO_PERSON_HOLD_REASONS: readonly HoldReason[] = ["fraud", "security"];
/** Suspending or reinstating needs a sign-in to the portal no older than this (ADR-071). */
export const LIFECYCLE_SIGN_IN_MINUTES = 10;
/** A suspension is looked at again by this many days, unless a date is given. */
export const HOLD_REVIEW_DAYS = 90;

export const adminSuspendSchema = z.object({
  reasonCode: z.enum(HOLD_REASONS),
  reason: adminReasonSchema.shape.reason,
  caseRef: z.string().trim().max(64).optional(),
  reviewOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional(),
});
export type AdminSuspendInput = z.infer<typeof adminSuspendSchema>;

/** Who in a business gets a message from Bukzora (ADR-102). */
export const BUSINESS_MESSAGE_AUDIENCES = ["owners", "owners_and_managers", "everyone"] as const;
export type BusinessMessageAudience = (typeof BUSINESS_MESSAGE_AUDIENCES)[number];

/** A message from Bukzora that a business reads in the app and gets as a phone alert (ADR-102). */
export const businessMessageSchema = z.object({
  audience: z.enum(BUSINESS_MESSAGE_AUDIENCES),
  text: z.string().trim().min(5, "Write the message.").max(500, "Keep the message to 500 characters."),
});
