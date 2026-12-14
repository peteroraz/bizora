import { z } from "zod";
import { optionalPhoneSchema } from "./address.js";
import { ONLINE_HOME_PHOTO_MAX } from "./online.js";
import { STAFF_ROLES, isWeakPin } from "./staff-roles.js";
import { PRODUCT_PHOTO_MAX } from "./stock.js";

export { STAFF_ROLES, isWeakPin };

export const staffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof staffRoleSchema>;


export const pinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits.")
  .refine((pin) => !isWeakPin(pin), "Choose a PIN that is harder to guess.");

export const createStaffSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  role: staffRoleSchema,
  /** One shop, null for all shops (their PIN works on any shop phone), or left out for the first shop (ADR-077). */
  branchId: z.string().uuid().nullable().optional(),
  phoneE164: optionalPhoneSchema,
  pin: pinSchema,
});

export const resetStaffPinSchema = z.object({
  pin: pinSchema,
});

export const enrollDeviceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  branchId: z.string().uuid().optional(),
});

export const pinLoginSchema = z.object({
  staffId: z.string().uuid(),
  // Do not apply the weak-PIN rule here: a login only checks the stored hash.
  pin: z.string().regex(/^\d{4,6}$/),
});

/** Lockout policy (Addendum v1.2 §6). */
export { PIN_LOCKOUT, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from "./constants.js";

export const planFeatureSchema = z.enum(["multi_currency", "whatsapp_automation", "advanced_reports", "ai", "integrations", "online"]);
export type PlanFeature = z.infer<typeof planFeatureSchema>;

export const planLimitSchema = z.enum(["max_branches", "max_staff", "max_devices"]);
export type PlanLimit = z.infer<typeof planLimitSchema>;

export const planLimitsSchema = z.object({
  max_branches: z.number().int().positive(),
  max_staff: z.number().int().nonnegative(),
  max_devices: z.number().int().nonnegative(),
  /** Photo and voice reads a day (6d). Absent: the server's own daily limit applies. */
  ai_daily_reads: z.number().int().nonnegative().optional(),
  /** Photos a product may have (ADR-103). Absent: the most any plan allows (PRODUCT_PHOTO_MAX). */
  max_photos_per_product: z.number().int().min(1).max(PRODUCT_PHOTO_MAX).optional(),
  /** Photos on the Bukzora Online welcome page (ADR-103). Absent: ONLINE_HOME_PHOTO_MAX. */
  max_home_photos: z.number().int().min(0).max(ONLINE_HOME_PHOTO_MAX).optional(),
  /** Items shown on Bukzora Online at a time (ADR-103). Absent: no limit. */
  max_online_items: z.number().int().positive().optional(),
  features: z.object({
    multi_currency: z.boolean().default(false),
    whatsapp_automation: z.boolean().default(false),
    advanced_reports: z.boolean().default(false),
    ai: z.boolean().default(false),
    integrations: z.boolean().default(false),
    /** Bukzora Online: storefront, enquiries, shop poster (ADR-087). Plans from before it existed had it. */
    online: z.boolean().default(true),
  }),
});
export type PlanLimits = z.infer<typeof planLimitsSchema>;

/**
 * What a plan lets a business show (ADR-103): photos a product, photos on the online welcome page, and items on
 * its online page at a time (null: no limit). Photos and items over these stay saved; only the first ones show.
 */
export function planShowLimits(limits: Pick<PlanLimits, "max_photos_per_product" | "max_home_photos" | "max_online_items">) {
  return {
    productPhotos: limits.max_photos_per_product ?? PRODUCT_PHOTO_MAX,
    homePhotos: limits.max_home_photos ?? ONLINE_HOME_PHOTO_MAX,
    onlineItems: limits.max_online_items ?? null,
  };
}
export type PlanShowLimits = ReturnType<typeof planShowLimits>;
