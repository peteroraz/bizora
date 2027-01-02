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
  // My Books (ADR-113): see the book; change its name, lists and status; add to its lists while recording.
  "book.read",
  "book.manage",
  "book.record",
  // My Books records (ADR-114): correct, remove or move any record. Contributors correct only their own, the same day.
  "book.correct",
  // My Books downloads (ADR-123): the records as CSV, a printable statement, and the receipts as a ZIP.
  "book.export",
  // My Books collections (ADR-143): make lists and collections (rent, dues, levies). Payments are records (book.record).
  "book.collect",
  // Cooperatives (ADR-131): see the group's profile and rules; change the profile; change the rules.
  "coop.read",
  "coop.profile.manage",
  "coop.rules.manage",
  // Members (ADR-132): see the register; add and change members; see and keep their private details (next of kin).
  "coop.members.read",
  "coop.members.manage",
  "coop.members.private",
  "coop.collect",
  "coop.verify",
] as const;
export type SpacePermission = (typeof SPACE_PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<SpaceKind, Partial<Record<SpaceRole, readonly SpacePermission[]>>> = {
  book: {
    owner: ["space.members.read", "space.members.manage", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage", "book.read", "book.manage", "book.record", "book.correct", "book.export", "book.collect"],
    editor: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage", "book.read", "book.record", "book.correct", "book.export", "book.collect"],
    contributor: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage", "book.read", "book.record"],
    viewer: ["space.members.read", "space.evidence.read", "space.confirmations.read", "book.read"],
    // Auditors read and download everything, and change nothing (product spec 1.3).
    auditor: ["space.members.read", "space.evidence.read", "space.confirmations.read", "book.read", "book.export"],
  },
  group: {
    // The owner changes the rules; the owner and secretary keep the profile (section 1.4, roles). Officers see both.
    owner: ["space.members.read", "space.members.manage", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage", "coop.read", "coop.profile.manage", "coop.rules.manage", "coop.members.read", "coop.members.manage", "coop.members.private", "coop.collect", "coop.verify"],
    // Recording money: the collector and treasurer; checking it: the treasurer and chairman (ADR-136). Never their own.
    chairman: ["space.members.read", "space.evidence.read", "space.confirmations.read", "coop.read", "coop.members.read", "coop.verify"],
    treasurer: ["space.members.read", "space.evidence.read", "space.evidence.add", "space.confirmations.read", "space.confirmations.manage", "coop.read", "coop.members.read", "coop.members.private", "coop.collect", "coop.verify"],
    // The secretary keeps the register (section 1.4, roles); the collector sees members to collect from them.
    secretary: ["space.members.read", "coop.read", "coop.profile.manage", "coop.members.read", "coop.members.manage"],
    collector: ["space.members.read", "space.evidence.read", "space.evidence.add", "coop.read", "coop.members.read", "coop.collect"],
    auditor: ["space.members.read", "space.evidence.read", "space.confirmations.read", "coop.read", "coop.members.read"],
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
    /** Receipt reads and voice records are paid for in AI credits (ADR-120). */
    "ai_credits_per_month",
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

/**
 * My Books (ADR-113). A book's type sets its starting categories and what its total means. The total is never a bank
 * balance: "recorded" sums records, "holding" is money held for others, "owed" is money owed to and by the person.
 */
export const BOOK_TYPES = [
  "personal_expenses",
  "household_budget",
  "family_contributions",
  "giving",
  "school_fees",
  "building_project",
  "community_project",
  "association_dues",
  "money_sent",
  "money_collected",
  "personal_loans",
  "travel",
  "other",
] as const;
export type BookType = (typeof BOOK_TYPES)[number];
export type BookTotalMeaning = "recorded" | "holding" | "owed";

export function bookTotalMeaning(type: BookType): BookTotalMeaning {
  if (type === "money_collected") return "holding";
  if (type === "personal_loans") return "owed";
  return "recorded";
}

export type CategoryDirection = "in" | "out" | "both";

/** Starting categories for each type of book. People rename, add and hide them; nothing depends on these names. */
export const BOOK_STARTING_CATEGORIES: Record<BookType, readonly (readonly [string, CategoryDirection])[]> = {
  personal_expenses: [["Food", "out"], ["Transport", "out"], ["Airtime and data", "out"], ["Rent", "out"], ["Bills", "out"], ["Health", "out"], ["Clothing", "out"], ["Salary", "in"], ["Gift received", "in"], ["Other", "both"]],
  household_budget: [["Food and market", "out"], ["Rent", "out"], ["Electricity", "out"], ["Water", "out"], ["Gas and fuel", "out"], ["School", "out"], ["Health", "out"], ["Income", "in"], ["Other", "both"]],
  family_contributions: [["Contribution received", "in"], ["Family support", "out"], ["Ceremony", "out"], ["Medical", "out"], ["Other", "both"]],
  giving: [["Tithe or zakat", "out"], ["Offering", "out"], ["Building fund", "out"], ["Welfare", "out"], ["Other", "both"]],
  school_fees: [["School fees", "out"], ["Books and uniform", "out"], ["Transport", "out"], ["Feeding", "out"], ["Support received", "in"], ["Other", "both"]],
  building_project: [["Cement", "out"], ["Blocks", "out"], ["Sand and gravel", "out"], ["Iron rods", "out"], ["Roofing", "out"], ["Labour", "out"], ["Transport", "out"], ["Money received", "in"], ["Other", "both"]],
  community_project: [["Contribution received", "in"], ["Materials", "out"], ["Labour", "out"], ["Transport", "out"], ["Other", "both"]],
  association_dues: [["Dues paid", "out"], ["Levy", "out"], ["Dues received", "in"], ["Other", "both"]],
  money_sent: [["Family", "out"], ["Friends", "out"], ["Business", "out"], ["Other", "out"]],
  money_collected: [["Collected", "in"], ["Handed over", "out"], ["Spent for them", "out"], ["Other", "both"]],
  personal_loans: [["I lent", "out"], ["I borrowed", "in"], ["Paid back to me", "in"], ["I paid back", "out"]],
  travel: [["Transport", "out"], ["Lodging", "out"], ["Food", "out"], ["Other", "out"]],
  other: [["Money in", "in"], ["Money out", "out"]],
};

/** Currencies a book can be kept in. Fixed when the book is made. */
export const BOOK_CURRENCIES = ["NGN", "GHS", "KES", "XOF", "XAF", "ZAR", "UGX", "TZS", "RWF", "USD", "GBP", "EUR"] as const;

export const bookCreateSchema = z.object({
  name: z.string().trim().min(1, "Give the book a name.").max(120),
  type: z.enum(BOOK_TYPES),
  currency: z.enum(BOOK_CURRENCIES),
  timeZone: z.string().min(1).max(64).default("Africa/Lagos"),
  description: z.string().trim().max(300).optional(),
});

export const bookUpdateSchema = z.object({
  name: z.string().trim().min(1, "Give the book a name.").max(120).optional(),
  description: z.string().trim().max(300).nullable().optional(),
});

export const bookCategorySchema = z.object({
  name: z.string().trim().min(1, "Give it a name.").max(60),
  direction: z.enum(["in", "out", "both"]).default("both"),
});
export const bookCategoryUpdateSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), archived: z.boolean().optional() });

export const bookPersonSchema = z.object({
  name: z.string().trim().min(1, "Type their name.").max(120),
  phone: z.string().trim().max(32).optional(),
  note: z.string().trim().max(200).optional(),
});
export const bookPersonUpdateSchema = bookPersonSchema.partial();

/**
 * The kinds of record in a book (ADR-114). Money in and out; lending and borrowing, which leave something owed; and
 * paying back, which settles part or all of one lend or borrow. An expense is money out with a spending category.
 */
export const BOOK_ENTRY_KINDS = ["in", "out", "lend", "borrow", "repay_in", "repay_out"] as const;
export type BookEntryKind = (typeof BOOK_ENTRY_KINDS)[number];

/** What a paying-back record settles: money paid back to me settles a lend; money I pay back settles a borrow. */
export const BOOK_REPAY_SETTLES: Record<"repay_in" | "repay_out", "lend" | "borrow"> = { repay_in: "lend", repay_out: "borrow" };

/** Whether a record's money comes in or goes out of the person's hands, for choosing categories. */
export const bookEntryDirection = (kind: BookEntryKind): "in" | "out" => (kind === "in" || kind === "borrow" || kind === "repay_in" ? "in" : "out");

export const BOOK_ENTRY_MAX_RECEIPTS = 5;

const entryMinor = z.string().regex(/^[1-9]\d{0,14}$/, "Enter an amount more than 0.");
const entryDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-03.");
const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();

/**
 * One record (ADR-114). `id` is made on the phone, so sending it again never saves it twice. A person is either one
 * already in the book (`personId`) or a new name (`personName`), which is added to the book's people.
 */
export const bookEntrySchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(BOOK_ENTRY_KINDS),
    amountMinor: entryMinor,
    occurredAt: z.string().datetime({ offset: true }),
    personId: z.string().uuid().optional().nullable(),
    personName: z.string().trim().min(1).max(120).optional().nullable(),
    categoryId: z.string().uuid().optional().nullable(),
    note: optionalText(300),
    reference: optionalText(80),
    dueOn: entryDay.optional().nullable(),
    settlesEntryId: z.string().uuid().optional().nullable(),
    /** Receipts already uploaded to this book (ADR-116), kept unchanged as evidence on the record. */
    evidenceIds: z.array(z.string().uuid()).max(BOOK_ENTRY_MAX_RECEIPTS, `Attach at most ${BOOK_ENTRY_MAX_RECEIPTS} receipts.`).optional(),
    /** The person saw that a receipt is already on another record and chose to add it anyway. */
    allowRepeatReceipt: z.boolean().optional(),
    /** The reading (receipt or voice) the form was filled from, so what the person kept can be measured. */
    readingId: z.string().uuid().optional().nullable(),
    /** ADR-143: the person's line in a collection this Money in pays. */
    collectionDueId: z.string().uuid().optional().nullable(),
  })
  .superRefine((value, ctx) => {
    const lending = value.kind === "lend" || value.kind === "borrow";
    const repaying = value.kind === "repay_in" || value.kind === "repay_out";
    if (lending && !value.personId && !value.personName) ctx.addIssue({ code: "custom", path: ["personName"], message: "Say who it is with." });
    if (value.dueOn && !lending) ctx.addIssue({ code: "custom", path: ["dueOn"], message: "Only lending and borrowing have a due date." });
    if (repaying && !value.settlesEntryId) ctx.addIssue({ code: "custom", path: ["settlesEntryId"], message: "Choose what is being paid back." });
    if (!repaying && value.settlesEntryId) ctx.addIssue({ code: "custom", path: ["settlesEntryId"], message: "Only paying back settles something owed." });
    if (value.collectionDueId && value.kind !== "in") ctx.addIssue({ code: "custom", path: ["collectionDueId"], message: "A collection is paid with money in." });
  });
export type BookEntryInput = z.infer<typeof bookEntrySchema>;

/**
 * Correct or remove a record (ADR-114). The old record is never changed: `id` names the cancelling record, and a
 * `replacement`, when given, is the corrected record. Without one, the record is removed from the totals.
 */
export const bookEntryCorrectSchema = z.object({
  id: z.string().uuid(),
  reason: optionalText(200),
  replacement: bookEntrySchema.optional(),
});

/** Move a record to another of the person's books in the same money (ADR-114). */
export const bookEntryMoveSchema = z.object({
  id: z.string().uuid(),
  newId: z.string().uuid(),
  toBookId: z.string().uuid(),
});

/** A period for a report or download (ADR-123): both days included, in the book's time zone. Neither means all time. */
export const bookPeriodSchema = z
  .object({ from: entryDay.optional(), to: entryDay.optional() })
  .refine((value) => !value.from || !value.to || value.from <= value.to, { message: "The start of the period must come before its end.", path: ["to"] });
export type BookPeriod = z.infer<typeof bookPeriodSchema>;

/** At most this many records in a printable statement; a longer period is split. */
export const BOOK_STATEMENT_MAX_RECORDS = 2000;
/** At most this many receipts, and this many bytes, in one ZIP. */
export const BOOK_RECEIPTS_ZIP_MAX_FILES = 1000;
export const BOOK_RECEIPTS_ZIP_MAX_BYTES = 1024 * 1024 * 1024;

/**
 * My Books pilot measures for Bukzora staff (ADR-124). Counts per person and accuracy of AI reads: no amounts, nothing
 * anyone typed. AI cost is in micros (millionths of a dollar), as text.
 */
/** The pilot's short question at week 2 and week 4 (ADR-129, plan 6.2). */
export const PILOT_FEEDBACK_WEEKS = [2, 4] as const;
export const PILOT_FEEDBACK_ANSWERS = ["very", "somewhat", "not_yet", "skipped"] as const;
export type PilotFeedbackAnswer = (typeof PILOT_FEEDBACK_ANSWERS)[number];
export const PILOT_FEEDBACK_COMMENT_MAX = 500;
export const pilotFeedbackSchema = z
  .object({
    week: z.union([z.literal(2), z.literal(4)]),
    answer: z.enum(PILOT_FEEDBACK_ANSWERS),
    comment: z.string().max(PILOT_FEEDBACK_COMMENT_MAX).optional().nullable(),
  })
  .strict();
export type PilotFeedbackTally = Record<PilotFeedbackAnswer, number>;

export type MyBooksMeasures = {
  days: number;
  since: string;
  month: string;
  totals: {
    people: number;
    withBook: number;
    activeInPeriod: number;
    /** Records people added (corrections and moves not counted again); how many began from a receipt or voice read is `saved` below. */
    records: { added: number; corrected: number; removed: number };
    /** People who added records in 3 of the last 4 weeks, out of those who have had a book for 4 weeks or more. Target ≥ 50%. */
    steady: { people: number; of: number };
    receipts: { reads: number; saved: number; noneWrong: number; fields: number; wrong: number; checked: number; checkedRight: number };
    voice: { reads: number; saved: number; noneWrong: number; fields: number; wrong: number; checked: number; checkedRight: number };
    /** Links made at least 3 days ago, and how many were answered within 3 days. Target ≥ 40%. */
    links: { made: number; answered: number; due: number; answeredIn3Days: number };
    ai: { usedMicros: string; activePeople: number; perActivePersonMicros: string };
  };
  calls: { id: string; name: string; reason: "noBook" | "noRecord" | "quiet"; days: number; lastRecordAt: string | null }[];
  /** Answers to the week-2 and week-4 question, and the latest comments (ADR-129). */
  feedback: { week2: PilotFeedbackTally; week4: PilotFeedbackTally; comments: { id: string; userId: string; name: string; week: 2 | 4; answer: PilotFeedbackAnswer; comment: string; at: string }[] };
  people: {
    id: string;
    name: string;
    email: string | null;
    switchedOn: boolean;
    startedAt: string | null;
    books: number;
    records: number;
    weeksActive: number;
    lastRecordAt: string | null;
    receiptReads: number;
    voiceReads: number;
    linksMade: number;
    linksAnswered: number;
    aiMicros: string;
  }[];
};

/** A printable statement of a book's records (ADR-123): opening balance, each record with a running balance, closing balance. */
export type BookStatement = {
  book: { name: string; currency: string; owner: string | null };
  period: { from: string | null; to: string | null };
  madeOn: string;
  opening: string;
  received: string;
  paidOut: string;
  closing: string;
  lines: {
    id: string;
    day: string;
    type: "in" | "out" | "lend" | "borrow" | "repay_in" | "repay_out";
    person: string | null;
    category: string | null;
    reference: string | null;
    note: string | null;
    received: string | null;
    paidOut: string | null;
    balance: string;
    receipts: number;
  }[];
};

/** Money as text (bigint minor units), in a book's currency. */
export type BookReport = {
  period: { from: string | null; to: string | null };
  currency: string;
  /** Live records in the period. */
  totals: { moneyIn: string; moneyOut: string; difference: string; lent: string; borrowed: string; paidBackToYou: string; youPaidBack: string; records: number };
  /** Now, whatever the period: what is still owed, and the part past its due date. */
  owed: { owedToYou: string; youOwe: string; overdueToYou: string; overdueYouOwe: string };
  byCategory: { categoryId: string | null; name: string | null; moneyIn: string; moneyOut: string; records: number }[];
  byMonth: { month: string; moneyIn: string; moneyOut: string }[];
  byPerson: { personId: string; name: string; moneyIn: string; moneyOut: string; owedToYou: string; youOwe: string }[];
  confirmations: { waiting: number; answered: number };
  /** Receipts on the period's records (each file once), and whether they fit in one download. */
  receipts: { files: number; bytes: number; fitsOneDownload: boolean };
};

export const bookEntriesQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  from: entryDay.optional(),
  to: entryDay.optional(),
  q: z.string().trim().max(80).optional(),
  kind: z.enum(BOOK_ENTRY_KINDS).optional(),
  personId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * A spoken record (ADR-116): the person says what happened, e.g. "I paid Emeka twenty thousand naira for cement
 * today". The sound is read once and never kept (ADR-018).
 */
export const BOOK_VOICE_AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/m4a", "audio/aac", "audio/x-m4a"] as const;
export const BOOK_VOICE_MAX_SECONDS = 60;
const BOOK_VOICE_MAX_BYTES = 3 * 1024 * 1024;
export const bookVoiceSchema = z.object({
  mimeType: z.enum(BOOK_VOICE_AUDIO_TYPES),
  data: z
    .string()
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Send the recording as base64.")
    .max(Math.ceil((BOOK_VOICE_MAX_BYTES * 4) / 3) + 4, "That recording is too long. Keep it under a minute."),
});

export const VOICE_RECORD_FIELDS = ["kind", "amount", "date", "personName", "category", "note"] as const;
export type VoiceRecordField = (typeof VOICE_RECORD_FIELDS)[number];
/** kind is one of BOOK_ENTRY_KINDS; amount is minor units as a string; date is YYYY-MM-DD; category is a category id of the book. */
export type VoiceRecordReading = Record<VoiceRecordField, { value: string | null; confidence: ReceiptConfidence }>;

/**
 * Files that are read into several records to check (ADR-140): voice notes, Word and Excel files, and CSV. Photos and
 * PDFs are read as one receipt. Every kind is kept unchanged as the records' proof.
 */
export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const EVIDENCE_AUDIO_TYPES = ["audio/ogg", "audio/mpeg", "audio/wav", "audio/mp4", "audio/aac", "audio/webm", "audio/amr"] as const;
export const EVIDENCE_RECORDS_TYPES = [...EVIDENCE_AUDIO_TYPES, DOCX_TYPE, XLSX_TYPE, "text/csv"] as const;
export const readsAsRecords = (contentType: string) => (EVIDENCE_RECORDS_TYPES as readonly string[]).includes(contentType);
/** At most this many records are read from one file; the person is told when there were more. */
export const FILE_RECORDS_MAX = 50;

const EVIDENCE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/webm": "webm",
  "audio/amr": "amr",
  [DOCX_TYPE]: "docx",
  [XLSX_TYPE]: "xlsx",
  "text/csv": "csv",
};
/** The file name ending for a kept file's type, without the dot ("bin" for one it doesn't know). */
export const evidenceExtension = (contentType: string) => EVIDENCE_EXTENSIONS[contentType] ?? "bin";

/**
 * Request confirmation on a Money Out record (ADR-117). The recipient's name is as the sender knows them; the phone
 * only opens WhatsApp on the sender's phone and is never sent to Bukzora.
 */
export const bookConfirmationSchema = z.object({
  recipientLabel: z.string().trim().min(2, "Type their name.").max(120),
  expiresInDays: z.coerce.number().int().min(1).max(CONFIRMATION_MAX_DAYS).default(CONFIRMATION_DEFAULT_DAYS),
  /** Show the record's receipt on the link. Off unless the sender ticks it. */
  showReceipt: z.boolean().default(false),
});

/** The country a book's currency points to, for reading a phone number typed without a country code. */
export const BOOK_CURRENCY_COUNTRY: Partial<Record<(typeof BOOK_CURRENCIES)[number], string>> = {
  NGN: "NG",
  GHS: "GH",
  KES: "KE",
  ZAR: "ZA",
  UGX: "UG",
  TZS: "TZ",
  RWF: "RW",
};

/** Proof added to a record that stands (ADR-118): files already uploaded to the book, kept unchanged. */
export const bookEntryProofSchema = z.object({
  evidenceIds: z.array(z.string().uuid()).min(1, "Choose the proof to add.").max(BOOK_ENTRY_MAX_RECEIPTS),
  allowRepeatReceipt: z.boolean().optional(),
});
