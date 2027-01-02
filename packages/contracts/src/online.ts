import { z } from "zod";
import { optionalPhoneSchema } from "./address.js";

/**
 * Bukzora Online (ADR-078): a business's public storefront at its link name, built from chosen products, services and
 * remembered typed items. Nothing here ever carries a cost, a stock count, a supplier or a customer.
 */

/** How a listed item's price shows: the selling price, "Request price", or no price line. */
export const ONLINE_PRICE_MODES = ["price", "request", "hidden"] as const;
export type OnlinePriceMode = (typeof ONLINE_PRICE_MODES)[number];

/** How availability shows: worked out from stock as words, or always "Contact seller". */
export const ONLINE_AVAILABILITY_MODES = ["stock", "contact"] as const;
export type OnlineAvailabilityMode = (typeof ONLINE_AVAILABILITY_MODES)[number];

/** What a customer sees about availability. Never a number. */
export type OnlineAvailability = "in_stock" | "low" | "out" | "contact";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-24.");
const shortText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable();

export const onlineSettingsSchema = z.object({
  published: z.boolean().optional(),
  headline: shortText(160).optional(),
  whatsappE164: optionalPhoneSchema,
  hoursText: shortText(280).optional(),
  showPhone: z.boolean().optional(),
  /** ADR-078: search engines may list the storefront only when the owner turns this on. */
  showOnGoogle: z.boolean().optional(),
  /** ADR-079: off shows every item as "Ask for price". */
  showPrices: z.boolean().optional(),
});
export type OnlineSettingsInput = z.infer<typeof onlineSettingsSchema>;

const listingFields = {
  category: shortText(60).optional(),
  description: shortText(1000).optional(),
  priceMode: z.enum(ONLINE_PRICE_MODES).optional(),
  availabilityMode: z.enum(ONLINE_AVAILABILITY_MODES).optional(),
  featured: z.boolean().optional(),
  newUntil: day.nullable().optional(),
  promoText: shortText(80).optional(),
  promoFrom: day.nullable().optional(),
  promoTo: day.nullable().optional(),
  position: z.number().int().min(0).max(100000).optional(),
};

/** List one item: a product or service, or a remembered typed item. */
export const onlineListingCreateSchema = z
  .object({ productId: z.string().uuid().optional(), savedItemId: z.string().uuid().optional(), ...listingFields })
  .refine((value) => Boolean(value.productId) !== Boolean(value.savedItemId), { message: "Choose one item.", path: ["productId"] })
  .refine((value) => !value.promoFrom || !value.promoTo || value.promoFrom <= value.promoTo, { message: "The promotion ends before it starts.", path: ["promoTo"] });

/** ADR-079: add every item the search finds, of one kind or all, in one go. */
export const ONLINE_ADD_ALL_KINDS = ["all", "product", "service", "item"] as const;
export const onlineAddAllSchema = z.object({
  q: z.string().trim().max(80).optional(),
  kind: z.enum(ONLINE_ADD_ALL_KINDS).optional(),
});

/** Photos on a storefront's welcome page (ADR-079). */
export const ONLINE_HOME_PHOTO_MAX = 6;

export const onlineListingUpdateSchema = z
  .object(listingFields)
  .refine((value) => !value.promoFrom || !value.promoTo || value.promoFrom <= value.promoTo, { message: "The promotion ends before it starts.", path: ["promoTo"] });

/** One item as the public sees it. */
export type PublicOnlineItem = {
  slug: string;
  name: string;
  kind: "product" | "service" | "item";
  description: string | null;
  category: string | null;
  priceMinor: string | null;
  priceMode: OnlinePriceMode;
  unit: string | null;
  availability: OnlineAvailability | null;
  /** Photo ids with a short version, so their addresses change when a photo changes. */
  photos: { id: string; v: string }[];
  featured: boolean;
  isNew: boolean;
  promo: string | null;
  /** The last day of the promotion, when it has one (ADR-079: "Ends in 2 days"). */
  promoEnds: string | null;
};

export type PublicStorefront = {
  handle: string;
  /**
   * ADR-142: the one account the shop takes payment into, as the owner set it in Bukzora. Shown before a customer opens
   * WhatsApp, so a stranger holding the shop's WhatsApp line can't send another. `changedOn` is the day a change took
   * effect, shown for 30 days after.
   */
  paymentAccount: PublicPaymentAccount | null;
  name: string;
  about: string | null;
  headline: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  hours: string | null;
  color: string | null;
  hasLogo: boolean;
  currency: string;
  showOnGoogle: boolean;
  /** ADR-079: the welcome page's photos, in order. */
  homePhotos: { id: string; v: string }[];
  /** ADR-079: the business's own day, for "Ends today" on promotions. */
  today: string;
  items: PublicOnlineItem[];
};

/** Lowercase letters, numbers and single dashes, from an item's name: "Samsung 55\" Smart TV" → "samsung-55-smart-tv". */
export function onlineSlug(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "item";
}

/** Where a shared link came from, kept on the link as ?via= for counting later. No cookies. */
export const SHARE_NETWORKS = ["whatsapp", "facebook", "instagram", "tiktok", "linkedin", "copy", "more"] as const;
export type ShareNetwork = (typeof SHARE_NETWORKS)[number];

/**
 * ADR-080: an enquiry from a storefront. Name and phone are needed; where they are and what they want are not. The
 * phone is read as the business's country unless it has a country code. `website` is a field people never see:
 * anything in it means a robot filled the form. `openedMs` is how long the form was open.
 */
export const enquiryCreateSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(120),
  phone: z.string().trim().min(5, "Enter your phone number.").max(30),
  location: shortText(200).optional(),
  comment: shortText(1000).optional(),
  item: z.string().trim().max(80).optional(),
  consent: z.literal(true, { errorMap: () => ({ message: "Tick the box to agree to be contacted." }) }),
  website: z.string().max(200).optional(),
  openedMs: z.number().int().min(0).max(86_400_000).optional(),
  via: z.enum(SHARE_NETWORKS).optional(),
});
export type EnquiryCreateInput = z.infer<typeof enquiryCreateSchema>;

export const ENQUIRY_STATUSES = ["new", "handled"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const enquiryUpdateSchema = z
  .object({ status: z.enum(ENQUIRY_STATUSES).optional(), customerId: z.string().uuid().optional() })
  .refine((value) => value.status !== undefined || value.customerId !== undefined, { message: "Nothing to change." });

/** How long enquiries are kept (ADR-080). */
export const ENQUIRY_KEEP_MONTHS = 12;

/**
 * ADR-092: an order from a storefront's order list, saved before it is sent on WhatsApp. Name and phone are needed so
 * the business knows who ordered even if the chat is lost. Items are named by their link; the server prices them
 * from the storefront, never from what the phone sends.
 */
export const ONLINE_ORDER_MAX_LINES = 50;
export const ONLINE_ORDER_MAX_QUANTITY = 9999;
export const onlineOrderCreateSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(120),
  phone: z.string().trim().min(5, "Enter your phone number.").max(30),
  lines: z
    .array(z.object({ item: z.string().trim().min(1).max(80), quantity: z.number().int().min(1).max(ONLINE_ORDER_MAX_QUANTITY) }))
    .min(1, "Add something to your list.")
    .max(ONLINE_ORDER_MAX_LINES),
  consent: z.literal(true, { errorMap: () => ({ message: "Tick the box to agree to be contacted." }) }),
  website: z.string().max(200).optional(),
  openedMs: z.number().int().min(0).max(86_400_000).optional(),
  via: z.enum(SHARE_NETWORKS).optional(),
});
export type OnlineOrderCreateInput = z.infer<typeof onlineOrderCreateSchema>;

/** Open until a sale is made from it, or someone closes it. An open order older than a week shows as old. */
export const ONLINE_ORDER_STATUSES = ["open", "sold", "closed"] as const;
export type OnlineOrderStatus = (typeof ONLINE_ORDER_STATUSES)[number];
export const ONLINE_ORDER_OLD_DAYS = 7;
export const onlineOrderUpdateSchema = z.object({ status: z.enum(["open", "closed"]) });

/** The order's number as people say it: W-1001. */
export const onlineOrderCode = (number: number) => `W-${number}`;

export type OnlineOrderLine = { listingId: string; productId: string | null; savedItemId: string | null; name: string; unit: string; quantity: number; priceMinor: string | null };
export type OnlineOrder = {
  id: string;
  code: string;
  name: string;
  phoneE164: string;
  lines: OnlineOrderLine[];
  totalMinor: string | null;
  currency: string;
  via: string | null;
  status: OnlineOrderStatus;
  old: boolean;
  saleId: string | null;
  saleNumber: string | null;
  handledAt: string | null;
  handledByName: string | null;
  createdAt: string;
};

/**
 * The shop's official payment account (ADR-142). The first one shows at once; every change or removal after it waits
 * 24 hours, and the owners are emailed each time, so someone who gets into the account can't switch it quietly.
 */
export const PAYMENT_ACCOUNT_DELAY_HOURS = 24;
/** How long the storefront says "Payment account changed on …" after a change. */
export const PAYMENT_ACCOUNT_CHANGED_NOTICE_DAYS = 30;

export const paymentAccountSchema = z.object({
  bankName: z.string().trim().min(2, "Enter the bank's name.").max(120),
  accountName: z.string().trim().min(2, "Enter the name on the account.").max(160),
  accountNumber: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, "").toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{5,34}$/, "Use the account number's digits (and letters, for an IBAN).")),
});
export type PaymentAccountInput = z.infer<typeof paymentAccountSchema>;

export type PublicPaymentAccount = { bankName: string; accountName: string; accountNumber: string; since: string; changedOn: string | null };

/** What the owner's screen shows: the account customers see now, and a change waiting to take effect. */
export type PaymentAccountView = {
  current: (PublicPaymentAccount & { setBy: string | null }) | null;
  pending: { bankName: string | null; accountName: string | null; accountNumber: string | null; removal: boolean; showsFrom: string; setBy: string | null; setAt: string } | null;
  /** Only the owner sets or changes it. */
  canChange: boolean;
};
