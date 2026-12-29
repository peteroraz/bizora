import { z } from "zod";

/**
 * The Bukzora screen lock (ADR-125). A sign-in with an email, Google or a username locks after a few minutes without a
 * tap, and opens again with the person's fingerprint or face (a passkey), their Bukzora PIN or their password. Shop
 * phones keep their own staff PIN lock (ADR-010).
 */
export const SCREEN_LOCK = {
  defaultMinutes: 5,
  minMinutes: 1,
  maxMinutes: 30,
  /** Wrong PINs or passwords in a row before the sign-in is ended. */
  tries: 5,
  /** Setting up or changing the PIN or a fingerprint needs a sign-in this recent, the lock opened this recently, or the password. */
  freshSignInMinutes: 10,
  freshOpenMinutes: 5,
  /** How long a fingerprint or face request waits for an answer. */
  passkeyTimeoutMs: 60_000,
  /** "Confirm it's you" (ADR-126) covers a short burst: approving several things in a row asks once. */
  confirmMinutes: 2,
} as const;

/**
 * The actions that ask "Confirm it's you" first (ADR-126), so someone at an open phone or a shop phone can't do them
 * in another person's name. Each names the action on the confirm screen and in the owner's alert.
 */
export const CONFIRM_ACTIONS = [
  "approve",
  "void_sale",
  "return_goods",
  "void_payment",
  "void_expense",
  "void_money_move",
  "void_supplier_entry",
  "reset_stock",
  "revalue_stock",
  "change_price",
  "change_price_list",
  "change_credit",
  "correct_record",
  "move_record",
  "delete_book",
  // Cooperatives (ADR-131): the rules decide what every member owes.
  "change_group_rules",
  // Books and groups (ADR-133): who can open them, and with which role.
  "invite_to_space",
  // Groups (ADR-136): verifying a contribution, or undoing a verified one.
  "check_group_money",
  // Groups (ADR-137): adding or waiving a penalty.
  "group_penalty",
  "invite_staff",
  "change_staff",
  "staff_pin",
  "staff_login",
  "shop_phone",
  "change_lock_rule",
  "work_permit",
  "close_shop",
  "change_payment_details",
  "download",
] as const;
export type ConfirmAction = (typeof CONFIRM_ACTIONS)[number];

export const UNLOCK_METHODS = ["any", "passkey", "pin"] as const;
export type UnlockMethod = (typeof UNLOCK_METHODS)[number];

/** 4 to 6 digits, not all the same and not a straight run, so "0000" and "1234" are refused. */
export const unlockPinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "Use 4 to 6 numbers.")
  .refine((pin) => !/^(\d)\1+$/.test(pin), "Don't use the same number every time.")
  .refine((pin) => !"0123456789".includes(pin) && !"9876543210".includes(pin), "Don't use numbers in a row, like 1234.");

export const setUnlockPinSchema = z.object({ pin: unlockPinSchema, password: z.string().max(200).optional() });

export const unlockSchema = z.discriminatedUnion("way", [
  z.object({ way: z.literal("pin"), pin: z.string().max(12) }),
  /** On a shop phone: the staff PIN of whoever is signed in (ADR-126). */
  z.object({ way: z.literal("staff_pin"), pin: z.string().max(12) }),
  z.object({ way: z.literal("password"), password: z.string().min(1).max(200) }),
  z.object({ way: z.literal("passkey"), response: z.record(z.string(), z.unknown()) }),
]);
export type UnlockInput = z.infer<typeof unlockSchema>;

export const passkeyStartSchema = z.object({ password: z.string().max(200).optional() });
export const passkeyFinishSchema = z.object({ response: z.record(z.string(), z.unknown()), label: z.string().trim().min(1).max(120) });

export const screenLockRuleSchema = z.object({
  minutes: z.number().int().min(SCREEN_LOCK.minMinutes).max(SCREEN_LOCK.maxMinutes),
  method: z.enum(UNLOCK_METHODS),
});
export const personalLockSchema = z.object({ minutes: z.number().int().min(SCREEN_LOCK.minMinutes).max(SCREEN_LOCK.maxMinutes) });

export type ScreenLockStatus = {
  /** Who is signed in, for the lock screen. */
  user: { id: string; displayName: string };
  /** False on shop phones, which keep their staff PIN lock. */
  applies: boolean;
  locked: boolean;
  minutes: number;
  /** Who set the minutes and the rule: the business (owner or administrator), or the person (no business). */
  setBy: "business" | "person";
  method: UnlockMethod;
  hasPin: boolean;
  hasPassword: boolean;
  /** credentialId is the passkey's public id, so the phone can ask for it with no network. */
  passkeys: { id: string; credentialId: string; label: string; createdAt: string; lastUsedAt: string | null }[];
  /** When this sign-in began; a tap remembered from before it doesn't count. */
  signedInAt: string;
  /** A shop phone, where "Confirm it's you" asks for the staff PIN (ADR-126). */
  shopPhone: boolean;
  /** Wrong tries left before the sign-in is ended. */
  triesLeft: number;
  /** Proof is recent enough to set up or change the PIN or a fingerprint without typing the password. */
  fresh: boolean;
};
