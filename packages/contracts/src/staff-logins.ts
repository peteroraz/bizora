/**
 * Staff who sign in with a username (ADR-122): for staff with no email. The owner, an administrator or a manager
 * fills a short form; Bukzora makes a username like `ada@vigofoods` and a temporary password, and gives a link to send
 * on WhatsApp. At the first sign-in the person must choose their own password. A manager's new login, and a
 * manager's password reset, wait for the owner or an administrator to approve them.
 */
import { z } from "zod";
import { phoneE164Schema } from "./address.js";
import { HANDLE_PATTERN } from "./handles.js";
import { roleSchema } from "./identity.js";
import { passwordSchema } from "./password.js";

/** The part before the @: letters, numbers and dots, from the person's name. */
export const USERNAME_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9.]{0,28}[a-z0-9])?$/;
/** A whole username: name@business-handle. The handle has no dots, so a username is never mistaken for an email. */
export function isStaffUsername(value: string) {
  const at = value.lastIndexOf("@");
  if (at <= 0) return false;
  return USERNAME_NAME_PATTERN.test(value.slice(0, at)) && HANDLE_PATTERN.test(value.slice(at + 1));
}

/** A temporary password works for this long; after that, the owner or a manager makes a new one. */
export const TEMPORARY_PASSWORD_DAYS = 7;
/** A photo of the person, made small on the phone first: JPEG or PNG, at most this size. */
export const STAFF_PHOTO_MAX_BYTES = 200 * 1024;

const name = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label}.`)
    .max(60, `The ${label} is too long.`)
    .regex(/\p{L}/u, `Enter the ${label}.`);

export const createStaffLoginSchema = z
  .object({
    firstName: name("first name"),
    surname: name("surname"),
    phoneE164: phoneE164Schema,
    role: roleSchema.refine((role) => role !== "OWNER", "There is one owner. Choose another job."),
    branchId: z.string().uuid().nullable().optional(),
    photo: z
      .object({ mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]), data: z.string().min(4).max(Math.ceil((STAFF_PHOTO_MAX_BYTES * 4) / 3) + 4) })
      .optional(),
  })
  .strict();
export type CreateStaffLogin = z.infer<typeof createStaffLoginSchema>;

/** The first sign-in: the temporary password, then the person's own. */
export const firstPasswordSchema = z
  .object({
    username: z.string().trim().toLowerCase().refine(isStaffUsername, "Enter your username, like ada@yourshop."),
    temporaryPassword: z.string().min(1, "Enter the temporary password you were sent."),
    newPassword: passwordSchema,
  })
  .strict();

export type StaffLoginRequestKind = "create" | "reset";

/** What the person who made or reset a login gets back, to send on WhatsApp. Shown once. */
export type StaffLoginCredentials = {
  membershipId: string;
  username: string;
  temporaryPassword: string;
  expiresAt: string | null;
  /** The sign-in page with the username filled in. */
  link: string;
  /** wa.me link with the message, to the phone given. */
  whatsAppHref: string;
  /** A manager's request: works only once the owner or an administrator approves it. */
  waitingForApproval: boolean;
};
