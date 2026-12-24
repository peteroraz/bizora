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
} as const;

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
  /** Wrong tries left before the sign-in is ended. */
  triesLeft: number;
  /** Proof is recent enough to set up or change the PIN or a fingerprint without typing the password. */
  fresh: boolean;
};
