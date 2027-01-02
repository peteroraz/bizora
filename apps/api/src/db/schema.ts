import { sql } from "drizzle-orm";
import type { OpeningHours } from "@bizora/contracts";
import { bigint, boolean, char, check, customType, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
};

export const countries = pgTable("countries", {
  code: varchar("code", { length: 2 }).primaryKey(),
  name: text("name").notNull(),
  defaultCurrencyCode: varchar("default_currency_code", { length: 3 }).notNull(),
  timezones: text("timezones").array().notNull(),
  callingCode: varchar("calling_code", { length: 16 }),
  subdivisionLabel: text("subdivision_label").notNull(),
  subdivisionRequired: boolean("subdivision_required").notNull(),
  postalCodeRequired: boolean("postal_code_required").notNull(),
  postalCodeRegex: text("postal_code_regex"),
});

export const subdivisions = pgTable(
  "subdivisions",
  {
    countryCode: varchar("country_code", { length: 2 }).notNull(),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.countryCode, table.code] }),
    foreignKey({
      name: "subdivisions_country_fk",
      columns: [table.countryCode],
      foreignColumns: [countries.code],
    }),
  ],
);

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    line1: varchar("line1", { length: 200 }).notNull(),
    line2: varchar("line2", { length: 200 }),
    city: varchar("city", { length: 120 }).notNull(),
    subdivisionCode: varchar("subdivision_code", { length: 16 }),
    postalCode: varchar("postal_code", { length: 32 }),
    countryCode: varchar("country_code", { length: 2 }).notNull(),
    marketOrPlaza: varchar("market_or_plaza", { length: 200 }),
    lineOrBlock: varchar("line_or_block", { length: 80 }),
    shopNumber: varchar("shop_number", { length: 40 }),
    ...timestamps,
  },
  (table) => [
    index("addresses_tenant_id_idx").on(table.tenantId),
    uniqueIndex("addresses_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "addresses_country_fk",
      columns: [table.countryCode],
      foreignColumns: [countries.code],
    }),
    foreignKey({
      name: "addresses_subdivision_fk",
      columns: [table.countryCode, table.subdivisionCode],
      foreignColumns: [subdivisions.countryCode, subdivisions.code],
    }),
  ],
);

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey(),
    name: varchar("name", { length: 160 }).notNull(),
    slug: varchar("slug", { length: 160 }).notNull().unique(),
    /** The business's own link name (migration 0024, ADR-024): <web address>/<handle>. */
    handle: varchar("handle", { length: 40 }).notNull().unique(),
    about: varchar("about", { length: 280 }),
    logoUrl: varchar("logo_url", { length: 2048 }),
    primaryColor: varchar("primary_color", { length: 7 }).notNull().default("#1D4ED8"),
    accentColor: varchar("accent_color", { length: 7 }).notNull().default("#0F172A"),
    receiptMessage: varchar("receipt_message", { length: 300 }),
    invoiceMessage: varchar("invoice_message", { length: 500 }),
    documentTerms: varchar("document_terms", { length: 1000 }),
    onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
    addressId: uuid("address_id"),
    phoneE164: varchar("phone_e164", { length: 20 }),
    traderProfile: jsonb("trader_profile"),
    /** A sample business for demonstrations (migration 0039, ADR-045): marked everywhere, removable with a script. */
    isSample: boolean("is_sample").notNull().default(false),
    /** Bukzora's hold (migration 0054, ADR-071): none or suspended, the category of reason and since when. Details are in business_lifecycle_events. */
    bizoraHold: varchar("bizora_hold", { length: 12 }).$type<"none" | "suspended">().notNull().default("none"),
    holdReasonCode: varchar("hold_reason_code", { length: 24 }),
    holdSince: timestamp("hold_since", { withTimezone: true }),
    /** ADR-125: the screen lock for everyone in the business: minutes without a tap, and how it may be opened. */
    screenLockMinutes: smallint("screen_lock_minutes").notNull().default(5),
    unlockMethod: varchar("unlock_method", { length: 8 }).$type<"any" | "passkey" | "pin">().notNull().default("any"),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: "organizations_address_fk",
      columns: [table.id, table.addressId],
      foreignColumns: [addresses.tenantId, addresses.id],
    }),
  ],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    // Null only for staff users (kind = 'staff'), who sign in with a PIN on an enrolled shop device.
    email: varchar("email", { length: 320 }).unique(),
    passwordHash: varchar("password_hash", { length: 255 }),
    displayName: varchar("display_name", { length: 120 }).notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    kind: varchar("kind", { length: 16 }).notNull().default("person"),
    /** What they wanted to do first when they signed up (ADR-106). Null for people who signed up before. */
    signupIntent: varchar("signup_intent", { length: 16 }).$type<"business" | "my_books" | "groups">(),
    /** ADR-122: staff who sign in with a username (kind 'username'), like ada@vigofoods. */
    username: varchar("username", { length: 80 }),
    firstName: varchar("first_name", { length: 60 }),
    surname: varchar("surname", { length: 60 }),
    phoneE164: varchar("phone_e164", { length: 20 }),
    /** A password made for them by someone else: they choose their own before anything opens. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    temporaryPasswordExpiresAt: timestamp("temporary_password_expires_at", { withTimezone: true }),
    /** ADR-125: minutes before the screen locks on a sign-in with no business (My Books). Null means 5. */
    screenLockMinutes: smallint("screen_lock_minutes"),
    ...timestamps,
  },
  (table) => [
    check("users_kind_ck", sql`${table.kind} IN ('person', 'staff', 'username')`),
    check("users_signup_intent_ck", sql`${table.signupIntent} IS NULL OR ${table.signupIntent} IN ('business', 'my_books', 'groups')`),
    check("users_person_email_ck", sql`${table.kind} <> 'person' OR ${table.email} IS NOT NULL`),
    check("users_staff_no_credentials_ck", sql`${table.kind} <> 'staff' OR (${table.email} IS NULL AND ${table.passwordHash} IS NULL)`),
    check("users_username_ck", sql`(${table.kind} = 'username') = (${table.username} IS NOT NULL) AND (${table.kind} <> 'username' OR ${table.email} IS NULL)`),
    uniqueIndex("users_username_idx").on(table.username).where(sql`${table.username} IS NOT NULL`),
  ],
);

export const userIdentities = pgTable(
  "user_identities",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    provider: varchar("provider", { length: 32 }).notNull(),
    providerSubject: varchar("provider_subject", { length: 255 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_identities_provider_subject_key").on(table.provider, table.providerSubject),
    index("user_identities_user_id_idx").on(table.userId),
  ],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    purpose: varchar("purpose", { length: 32 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("auth_tokens_user_purpose_idx").on(table.userId, table.purpose)],
);

export const businesses = pgTable(
  "businesses",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    countryCode: char("country_code", { length: 2 }).notNull(),
    baseCurrencyCode: char("base_currency_code", { length: 3 }).notNull(),
    timezone: varchar("timezone", { length: 64 }).notNull(),
    industryCode: varchar("industry_code", { length: 64 }),
    addressId: uuid("address_id"),
    phoneE164: varchar("phone_e164", { length: 20 }),
    businessType: varchar("business_type", { length: 64 }),
    otherCurrencies: boolean("other_currencies").notNull().default(false),
    staffCountBand: varchar("staff_count_band", { length: 16 }),
    branchCount: integer("branch_count"),
    whatYouSell: text("what_you_sell"),
    multiCurrencyEnabled: boolean("multi_currency_enabled").notNull().default(false),
    staffFeaturesEnabled: boolean("staff_features_enabled").notNull().default(true),
    salesFlow: varchar("sales_flow", { length: 10 }).notNull().default("simple"),
    /** What staff can sell (ADR-041, ADR-049): products from the list, any typed item, or both. New shops start on both. */
    salesItems: varchar("sales_items", { length: 10 }).notNull().default("both"),
    /** Remember a typed item for the whole business so the next sale can suggest it (ADR-049). */
    rememberItems: boolean("remember_items").notNull().default(true),
    /** A list of names is enough to start selling. Stock and prices can come later (ADR-049). */
    quickCatalog: boolean("quick_catalog").notNull().default(true),
    /** Goods come back within this many days of the sale; later needs the owner (migration 0047, ADR-059). */
    returnsWithinDays: integer("returns_within_days"),
    returnsOnReceipt: boolean("returns_on_receipt").notNull().default(false),
    /** Record a sale as just an amount, with no item (migration 0053, ADR-069). New shops start with it on. */
    amountSales: boolean("amount_sales").notNull().default(true),
    visibleModules: text("visible_modules")
      .array()
      .notNull()
      .default(sql`ARRAY['home','sales','stock','customers','debtors','money','staff','reports','settings']::text[]`),
    /** Opening hours per weekday (ADR-034); null means staff can work at any time. */
    openingHours: jsonb("opening_hours").$type<OpeningHours | null>(),
    ...timestamps,
  },
  (table) => [
    index("businesses_tenant_id_idx").on(table.tenantId),
    uniqueIndex("businesses_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "businesses_address_fk",
      columns: [table.tenantId, table.addressId],
      foreignColumns: [addresses.tenantId, addresses.id],
    }),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    addressId: uuid("address_id"),
    phoneE164: varchar("phone_e164", { length: 20 }),
    // A closed shop keeps its history (ADR-032).
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: uuid("closed_by"),
    closedReason: varchar("closed_reason", { length: 240 }),
    movedIntoBranchId: uuid("moved_into_branch_id"),
    // The owner's lock (ADR-034): staff cannot change anything in this shop until it is unlocked.
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: uuid("locked_by"),
    lockNote: varchar("lock_note", { length: 240 }),
    /** A warehouse keeps stock but does not sell at the counter (migration 0041, ADR-047). */
    kind: varchar("kind", { length: 12 }).$type<"shop" | "warehouse">().notNull().default("shop"),
    ...timestamps,
  },
  (table) => [
    index("branches_tenant_id_idx").on(table.tenantId),
    index("branches_business_id_idx").on(table.businessId),
    uniqueIndex("branches_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "branches_address_fk",
      columns: [table.tenantId, table.addressId],
      foreignColumns: [addresses.tenantId, addresses.id],
    }),
    foreignKey({
      name: "branches_tenant_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: varchar("role", { length: 32 }).notNull(),
    businessId: uuid("business_id"),
    branchId: uuid("branch_id"),
    /** The shop Bukzora opens in for someone who may work in more than one (ADR-032). */
    defaultBranchId: uuid("default_branch_id"),
    status: varchar("status", { length: 24 }).notNull().default("ACTIVE"),
    phoneE164: varchar("phone_e164", { length: 20 }),
    /** Gets storefront enquiries, besides the owner and managers (ADR-080). */
    receivesEnquiries: boolean("receives_enquiries").notNull().default(false),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("memberships_tenant_user_idx").on(table.tenantId, table.userId),
    uniqueIndex("memberships_tenant_id_id_key").on(table.tenantId, table.id),
    index("memberships_user_id_idx").on(table.userId),
    foreignKey({
      name: "memberships_tenant_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "memberships_tenant_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
  ],
);

export const permissions = pgTable("permissions", {
  id: uuid("id").primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  description: varchar("description", { length: 255 }).notNull(),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    role: varchar("role", { length: 32 }).notNull(),
    permissionId: uuid("permission_id").notNull(),
  },
  (table) => [primaryKey({ columns: [table.role, table.permissionId] })],
);

export const countryPacks = pgTable("country_packs", {
  code: char("code", { length: 2 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  defaultCurrencyCode: char("default_currency_code", { length: 3 }).notNull(),
  defaultTimezone: varchar("default_timezone", { length: 64 }).notNull(),
});

export const industryPacks = pgTable("industry_packs", {
  code: varchar("code", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
});

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    /** Null for an invitation sent by WhatsApp until it is accepted (ADR-077). */
    email: varchar("email", { length: 320 }),
    phoneE164: varchar("phone_e164", { length: 20 }),
    role: varchar("role", { length: 32 }).notNull(),
    businessId: uuid("business_id"),
    branchId: uuid("branch_id"),
    /** ADR-080: copied to the membership when the invitation is accepted. */
    receivesEnquiries: boolean("receives_enquiries").notNull().default(false),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    status: varchar("status", { length: 24 }).notNull().default("PENDING"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    invitedBy: uuid("invited_by").notNull(),
    acceptedBy: uuid("accepted_by"),
    ...timestamps,
  },
  (table) => [
    index("invitations_tenant_id_idx").on(table.tenantId),
    index("invitations_email_idx").on(table.email),
    foreignKey({
      name: "invitations_tenant_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "invitations_tenant_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
  ],
);


export const shopDevices = pgTable(
  "shop_devices",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    attemptsResetAt: timestamp("attempts_reset_at", { withTimezone: true }),
    /** Short number per organization (DEV3), used in provisional document numbers. */
    code: integer("code").notNull(),
  },
  (table) => [
    uniqueIndex("shop_devices_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("shop_devices_tenant_code_key").on(table.tenantId, table.code),
    index("shop_devices_tenant_branch_idx").on(table.tenantId, table.branchId),
    foreignKey({
      name: "shop_devices_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "shop_devices_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
  ],
);

export const staffCredentials = pgTable(
  "staff_credentials",
  {
    membershipId: uuid("membership_id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    pinHash: varchar("pin_hash", { length: 255 }).notNull(),
    pinUpdatedAt: timestamp("pin_updated_at", { withTimezone: true }).notNull().defaultNow(),
    attemptsResetAt: timestamp("attempts_reset_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "staff_credentials_membership_fk",
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
  ],
);

export const staffPinAttempts = pgTable(
  "staff_pin_attempts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    membershipId: uuid("membership_id"),
    succeeded: boolean("succeeded").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("staff_pin_attempts_device_member_idx").on(table.deviceId, table.membershipId, table.createdAt),
    index("staff_pin_attempts_device_idx").on(table.deviceId, table.createdAt),
    foreignKey({
      name: "staff_pin_attempts_device_fk",
      columns: [table.tenantId, table.deviceId],
      foreignColumns: [shopDevices.tenantId, shopDevices.id],
    }),
    foreignKey({
      name: "staff_pin_attempts_membership_fk",
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
  ],
);

export const plans = pgTable("plans", {
  code: varchar("code", { length: 32 }).primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  limits: jsonb("limits").notNull(),
  /** Free, paid or internal (ADR-087). */
  kind: varchar("kind", { length: 10 }).$type<"free" | "paid" | "internal">().notNull().default("paid"),
  description: varchar("description", { length: 300 }),
  retired: boolean("retired").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A plan's price for a length, in kobo (ADR-087). */
export const planPrices = pgTable(
  "plan_prices",
  {
    planCode: varchar("plan_code", { length: 32 }).notNull(),
    months: smallint("months").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("NGN"),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.planCode, table.months, table.currency] })],
);


export const organizationPlans = pgTable("organization_plans", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => organizations.id),
  planCode: varchar("plan_code", { length: 32 })
    .notNull()
    .references(() => plans.code),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** Limits set for this business in the Admin portal (ADR-039); missing keys use the plan. */
  limitOverrides: jsonb("limit_overrides").$type<Partial<Record<"max_branches" | "max_staff" | "max_devices" | "ai_monthly_credits", number>>>().notNull().default({}),
});

/** Switches for one business (migration 0039, ADR-045). No row: the product default. */
export const businessFeatures = pgTable(
  "business_features",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => organizations.id),
    feature: varchar("feature", { length: 32 }).notNull(),
    enabled: boolean("enabled").notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    changedByStaffId: uuid("changed_by_staff_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.feature] })],
);

/** Pilot measures (migration 0039, ADR-045): what happened, never who or what was said. */
export const pilotEvents = pgTable(
  "pilot_events",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => organizations.id),
    event: varchar("event", { length: 48 }).notNull(),
    detail: varchar("detail", { length: 48 }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("pilot_events_time_idx").on(table.occurredAt, table.event), index("pilot_events_tenant_idx").on(table.tenantId, table.occurredAt)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    tenantId: uuid("tenant_id"),
    membershipId: uuid("membership_id"),
    businessId: uuid("business_id"),
    branchId: uuid("branch_id"),
    refreshTokenHash: varchar("refresh_token_hash", { length: 64 }).notNull().unique(),
    familyId: uuid("family_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedBy: uuid("replaced_by"),
    userAgent: varchar("user_agent", { length: 512 }),
    ip: varchar("ip", { length: 64 }),
    deviceId: uuid("device_id"),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_family_id_idx").on(table.familyId),
    foreignKey({
      name: "sessions_tenant_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "sessions_tenant_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "sessions_tenant_membership_fk",
      columns: [table.tenantId, table.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: "sessions_tenant_device_fk",
      columns: [table.tenantId, table.deviceId],
      foreignColumns: [shopDevices.tenantId, shopDevices.id],
    }),
    index("sessions_device_id_idx").on(table.deviceId),
    check("sessions_scope_ck", sql`${table.branchId} IS NULL OR ${table.businessId} IS NOT NULL`),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id"),
    actorUserId: uuid("actor_user_id"),
    action: varchar("action", { length: 64 }).notNull(),
    entityType: varchar("entity_type", { length: 64 }).notNull(),
    entityId: uuid("entity_id"),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    metadataJson: text("metadata_json"),
    /** The book or group it happened in (ADR-107). */
    spaceId: uuid("space_id"),
    businessId: uuid("business_id"),
    branchId: uuid("branch_id"),
    actorType: varchar("actor_type", { length: 24 }).notNull().default("HUMAN"),
    source: varchar("source", { length: 64 }),
    ip: varchar("ip", { length: 64 }),
    userAgent: varchar("user_agent", { length: 512 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_events_tenant_id_idx").on(table.tenantId),
    index("audit_events_correlation_id_idx").on(table.correlationId),
  ],
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id"),
    name: varchar("name", { length: 160 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }),
    isWalkIn: boolean("is_walk_in").notNull().default(false),
    email: varchar("email", { length: 320 }),
    addressId: uuid("address_id"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    notesSummary: text("notes_summary"),
    creditAllowed: boolean("credit_allowed").notNull().default(false),
    creditLimitMinor: bigint("credit_limit_minor", { mode: "bigint" }),
    creditApprovedBy: uuid("credit_approved_by"),
    creditApprovedAt: timestamp("credit_approved_at", { withTimezone: true }),
    statementToken: varchar("statement_token", { length: 64 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
    /** Buys at this price list's prices (migration 0042, ADR-048). */
    priceListId: uuid("price_list_id"),
    /** Standard credit terms: a credit sale is due this many days later, with no comment needed (migration 0047). */
    creditTermsDays: integer("credit_terms_days"),
  },
  (table) => [
    index("customers_tenant_business_idx").on(table.tenantId, table.businessId),
    index("customers_tenant_business_name_idx").on(table.tenantId, table.businessId, table.name),
    uniqueIndex("customers_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "customers_tenant_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "customers_tenant_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "customers_tenant_address_fk",
      columns: [table.tenantId, table.addressId],
      foreignColumns: [addresses.tenantId, addresses.id],
    }),
  ],
);

export const customerNotes = pgTable(
  "customer_notes",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (table) => [
    index("customer_notes_customer_idx").on(table.tenantId, table.customerId, table.createdAt),
    uniqueIndex("customer_notes_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "customer_notes_customer_fk",
      columns: [table.tenantId, table.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      name: "customer_notes_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
  ],
);

export const customerFollowups = pgTable(
  "customer_followups",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    branchId: uuid("branch_id"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    assignedTo: uuid("assigned_to"),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("customer_followups_due_idx").on(table.tenantId, table.businessId, table.status, table.dueAt),
    uniqueIndex("customer_followups_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({
      name: "customer_followups_customer_fk",
      columns: [table.tenantId, table.customerId],
      foreignColumns: [customers.tenantId, customers.id],
    }),
    foreignKey({
      name: "customer_followups_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "customer_followups_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "customer_followups_assignee_fk",
      columns: [table.tenantId, table.assignedTo],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    tenantId: uuid("tenant_id").notNull().references(() => organizations.id),
    key: varchar("key", { length: 64 }).notNull(),
    scope: varchar("scope", { length: 120 }).notNull(),
    requestHash: char("request_hash", { length: 64 }).notNull(),
    membershipId: uuid("membership_id").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("in_progress"),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.key] }), index("idempotency_keys_created_idx").on(table.createdAt)],
);

export const documentSequences = pgTable(
  "document_sequences",
  {
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    documentType: varchar("document_type", { length: 32 }).notNull(),
    nextValue: bigint("next_value", { mode: "bigint" }).notNull().default(1n),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.businessId, table.documentType] }),
    foreignKey({
      name: "document_sequences_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
  ],
);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id"),
    code: varchar("code", { length: 20 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    accountType: varchar("account_type", { length: 16 }).notNull(),
    role: varchar("role", { length: 32 }).notNull(),
    isSystem: boolean("is_system").notNull().default(true),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("ledger_accounts_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("ledger_accounts_tenant_business_id_key").on(table.tenantId, table.businessId, table.id),
    uniqueIndex("ledger_accounts_business_code_key").on(table.tenantId, table.businessId, table.code),
    foreignKey({
      name: "ledger_accounts_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "ledger_accounts_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
  ],
);

export const ledgerPeriods = pgTable(
  "ledger_periods",
  {
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    periodStart: date("period_start").notNull(),
    status: varchar("status", { length: 8 }).notNull().default("open"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: uuid("locked_by"),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.businessId, table.periodStart] }),
    foreignKey({
      name: "ledger_periods_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id"),
    entryDate: date("entry_date").notNull(),
    periodStart: date("period_start").notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    sourceType: varchar("source_type", { length: 32 }).notNull(),
    sourceId: uuid("source_id").notNull(),
    postingKey: varchar("posting_key", { length: 160 }).notNull(),
    description: varchar("description", { length: 240 }).notNull(),
    reversesEntryId: uuid("reverses_entry_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (table) => [
    uniqueIndex("journal_entries_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("journal_entries_tenant_business_id_key").on(table.tenantId, table.businessId, table.id),
    uniqueIndex("journal_entries_posting_key").on(table.tenantId, table.postingKey),
    index("journal_entries_source_idx").on(table.tenantId, table.sourceType, table.sourceId),
    foreignKey({
      name: "journal_entries_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "journal_entries_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "journal_entries_period_fk",
      columns: [table.tenantId, table.businessId, table.periodStart],
      foreignColumns: [ledgerPeriods.tenantId, ledgerPeriods.businessId, ledgerPeriods.periodStart],
    }),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    accountId: uuid("account_id").notNull(),
    lineNo: smallint("line_no").notNull(),
    debitMinor: bigint("debit_minor", { mode: "bigint" }).notNull().default(0n),
    creditMinor: bigint("credit_minor", { mode: "bigint" }).notNull().default(0n),
    originalCurrencyCode: char("original_currency_code", { length: 3 }),
    originalAmountMinor: bigint("original_amount_minor", { mode: "bigint" }),
    fxRate: numeric("fx_rate", { precision: 24, scale: 10 }),
    memo: varchar("memo", { length: 240 }),
  },
  (table) => [
    uniqueIndex("journal_lines_entry_line_key").on(table.entryId, table.lineNo),
    index("journal_lines_account_idx").on(table.tenantId, table.accountId),
    foreignKey({
      name: "journal_lines_entry_fk",
      columns: [table.tenantId, table.businessId, table.entryId],
      foreignColumns: [journalEntries.tenantId, journalEntries.businessId, journalEntries.id],
    }),
    foreignKey({
      name: "journal_lines_account_fk",
      columns: [table.tenantId, table.businessId, table.accountId],
      foreignColumns: [ledgerAccounts.tenantId, ledgerAccounts.businessId, ledgerAccounts.id],
    }),
  ],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    /** Spaces and punctuation ignored, so a typed name can be found without reading every product (migration 0045, ADR-052). */
    compactKey: varchar("compact_key", { length: 160 }).notNull().default(""),
    category: varchar("category", { length: 60 }),
    baseUnit: varchar("base_unit", { length: 16 }).notNull(),
    priceMinor: bigint("price_minor", { mode: "bigint" }),
    defaultCostMinor: bigint("default_cost_minor", { mode: "bigint" }),
    lowStockLevel: bigint("low_stock_level", { mode: "bigint" }),
    barcode: varchar("barcode", { length: 64 }),
    trackStock: boolean("track_stock").notNull().default(true),
    /** Stock is kept in batches with expiry dates (migration 0049, ADR-061). */
    tracksBatches: boolean("tracks_batches").notNull().default(false),
    /** Each unit has a serial number or IMEI (migration 0050, ADR-062). */
    tracksSerials: boolean("tracks_serials").notNull().default(false),
    /**
     * The item this product is a variant of (migration 0040, ADR-046). Left out on insert, the database trigger
     * makes the product its own item (same ID), so every product always has one.
     */
    catalogItemId: uuid("catalog_item_id")
      .notNull()
      .$defaultFn(() => null as unknown as string),
    /** What makes this variant different, such as "Black / Large". Empty for an item's only variant. */
    variantLabel: varchar("variant_label", { length: 80 }),
    sku: varchar("sku", { length: 64 }),
    gtin: varchar("gtin", { length: 14 }),
    mpn: varchar("mpn", { length: 64 }),
    reference: varchar("reference", { length: 64 }),
    /** What it last cost to buy, per base unit: the supplier's price, and with charges (migration 0042, ADR-048). */
    lastPurchaseCostMinor: bigint("last_purchase_cost_minor", { mode: "bigint" }),
    lastLandedCostMinor: bigint("last_landed_cost_minor", { mode: "bigint" }),
    lastPurchasedAt: timestamp("last_purchased_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("products_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("products_tenant_business_id_key").on(table.tenantId, table.businessId, table.id),
    index("products_business_updated_idx").on(table.tenantId, table.businessId, table.updatedAt, table.id),
    index("products_compact_key_idx").on(table.tenantId, table.businessId, table.compactKey).where(sql`${table.archivedAt} is null`),
    foreignKey({
      name: "products_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
  ],
);

/** Items typed in at a sale, remembered so staff can pick them next time (ADR-041). No stock is kept for them. */
export const savedItems = pgTable(
  "saved_items",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    nameKey: varchar("name_key", { length: 160 }).notNull(),
    unit: varchar("unit", { length: 16 }).notNull().default("piece"),
    lastPriceMinor: bigint("last_price_minor", { mode: "bigint" }),
    timesSold: integer("times_sold").notNull().default(0),
    lastSoldAt: timestamp("last_sold_at", { withTimezone: true }),
    firstSoldAt: timestamp("first_sold_at", { withTimezone: true }),
    /** typed, import, voice, or migration. A later sale does not change how the item first arrived. */
    source: varchar("source", { length: 16 }).notNull().default("typed"),
    productId: uuid("product_id"),
    /** quick until someone starts tracking stock. managed once it points at a product. */
    catalogMode: varchar("catalog_mode", { length: 8 }).notNull().default("quick"),
    /** False when the unit is still the placeholder used for a name-only import. */
    unitSet: boolean("unit_set").notNull().default(true),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("saved_items_name_key").on(table.tenantId, table.businessId, table.nameKey),
    uniqueIndex("saved_items_tenant_business_id_key").on(table.tenantId, table.businessId, table.id),
    index("saved_items_recent_idx").on(table.tenantId, table.businessId, table.lastSoldAt),
    foreignKey({ name: "saved_items_tenant_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
  ],
);

/** Another name for the same thing: "Igbogbono" for Ogbono, or "Peak tin" for Peak Milk 400g (ADR-049). */
export const itemAliases = pgTable(
  "item_aliases",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    savedItemId: uuid("saved_item_id"),
    productId: uuid("product_id"),
    alias: varchar("alias", { length: 160 }).notNull(),
    aliasKey: varchar("alias_key", { length: 160 }).notNull(),
    /** The alias with spaces and punctuation ignored (migration 0045, ADR-052). */
    compactKey: varchar("compact_key", { length: 160 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (table) => [
    uniqueIndex("item_aliases_key").on(table.tenantId, table.businessId, table.aliasKey),
    index("item_aliases_compact_idx").on(table.tenantId, table.businessId, table.compactKey),
  ],
);

/** A unit this business sells in, such as cup or mudu, kept beside the standard list (ADR-049). */
export const businessUnits = pgTable(
  "business_units",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    code: varchar("code", { length: 16 }).notNull(),
    displayName: varchar("display_name", { length: 40 }).notNull(),
    pluralName: varchar("plural_name", { length: 40 }),
    standard: boolean("standard").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (table) => [uniqueIndex("business_units_code_key").on(table.tenantId, table.businessId, table.code)],
);

/** A cost the owner added later for a period. It never rewrites the sale or the books (ADR-049). */
export const costEstimates = pgTable("cost_estimates", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  savedItemId: uuid("saved_item_id"),
  productId: uuid("product_id"),
  estimatedCostMinor: bigint("estimated_cost_minor", { mode: "bigint" }).notNull(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  reason: varchar("reason", { length: 240 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
});

/** Categories, nested (migration 0040, ADR-046). */
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    parentId: uuid("parent_id"),
    name: varchar("name", { length: 60 }).notNull(),
    nameKey: varchar("name_key", { length: 60 }).notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    taxonomyCode: varchar("taxonomy_code", { length: 64 }),
    ...timestamps,
  },
  (table) => [uniqueIndex("categories_tenant_business_id_key").on(table.tenantId, table.businessId, table.id)],
);

/** Brands (migration 0040, ADR-046). */
export const brands = pgTable(
  "brands",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    nameKey: varchar("name_key", { length: 80 }).notNull(),
    manufacturer: varchar("manufacturer", { length: 120 }),
    website: varchar("website", { length: 200 }),
    logoUrl: varchar("logo_url", { length: 400 }),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (table) => [uniqueIndex("brands_tenant_business_id_key").on(table.tenantId, table.businessId, table.id), uniqueIndex("brands_name_key").on(table.tenantId, table.businessId, table.nameKey)],
);

/** What the trader thinks of as the item; its products are its variants (migration 0040, ADR-046). */
export const catalogItems = pgTable(
  "catalog_items",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    itemType: varchar("item_type", { length: 16 }).$type<"physical" | "service" | "digital" | "non_stock">().notNull().default("physical"),
    name: varchar("name", { length: 160 }).notNull(),
    description: varchar("description", { length: 2000 }),
    categoryId: uuid("category_id"),
    brandId: uuid("brand_id"),
    taxable: boolean("taxable").notNull().default(false),
    taxCode: varchar("tax_code", { length: 32 }),
    pricesIncludeTax: boolean("prices_include_tax").notNull().default(true),
    durationMinutes: integer("duration_minutes"),
    commissionBasisPoints: integer("commission_basis_points"),
    onlineTitle: varchar("online_title", { length: 160 }),
    shortDescription: varchar("short_description", { length: 300 }),
    slug: varchar("slug", { length: 160 }),
    seoTitle: varchar("seo_title", { length: 160 }),
    seoDescription: varchar("seo_description", { length: 300 }),
    onlineVisible: boolean("online_visible").notNull().default(false),
    itemCondition: varchar("item_condition", { length: 16 }),
    weightGrams: bigint("weight_grams", { mode: "bigint" }),
    lengthMm: integer("length_mm"),
    widthMm: integer("width_mm"),
    heightMm: integer("height_mm"),
    taxonomyCode: varchar("taxonomy_code", { length: 64 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [uniqueIndex("catalog_items_tenant_business_id_key").on(table.tenantId, table.businessId, table.id)],
);

export const productUnits = pgTable(
  "product_units",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    productId: uuid("product_id").notNull(),
    unitCode: varchar("unit_code", { length: 16 }).notNull(),
    baseQuantity: bigint("base_quantity", { mode: "bigint" }).notNull(),
    priceMinor: bigint("price_minor", { mode: "bigint" }),
    /** Whether stock may be bought in, and sold in, this pack (migration 0040). */
    forPurchase: boolean("for_purchase").notNull().default(true),
    forSale: boolean("for_sale").notNull().default(true),
  },
  (table) => [
    uniqueIndex("product_units_product_unit_key").on(table.productId, table.unitCode),
    foreignKey({
      name: "product_units_product_fk",
      columns: [table.tenantId, table.businessId, table.productId],
      foreignColumns: [products.tenantId, products.businessId, products.id],
    }),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    movementType: varchar("movement_type", { length: 16 }).notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    valueMinor: bigint("value_minor", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    reason: varchar("reason", { length: 32 }),
    note: varchar("note", { length: 240 }),
    supplier: varchar("supplier", { length: 160 }),
    supplierId: uuid("supplier_id"),
    paidFrom: varchar("paid_from", { length: 8 }),
    documentNumber: varchar("document_number", { length: 24 }),
    transferId: uuid("transfer_id"),
    countId: uuid("count_id"),
    journalEntryId: uuid("journal_entry_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    actorType: varchar("actor_type", { length: 16 }).notNull().default("HUMAN"),
    /** The part of the value that is delivery and other charges, and the delivery it came in (migration 0042). */
    chargesMinor: bigint("charges_minor", { mode: "bigint" }).notNull().default(0n),
    receiptId: uuid("receipt_id"),
  },
  (table) => [
    uniqueIndex("stock_movements_tenant_id_id_key").on(table.tenantId, table.id),
    index("stock_movements_product_idx").on(table.tenantId, table.productId, table.createdAt),
    index("stock_movements_branch_idx").on(table.tenantId, table.branchId, table.createdAt),
    foreignKey({
      name: "stock_movements_business_fk",
      columns: [table.tenantId, table.businessId],
      foreignColumns: [businesses.tenantId, businesses.id],
    }),
    foreignKey({
      name: "stock_movements_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "stock_movements_product_fk",
      columns: [table.tenantId, table.businessId, table.productId],
      foreignColumns: [products.tenantId, products.businessId, products.id],
    }),
  ],
);

export const stockBalances = pgTable(
  "stock_balances",
  {
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull().default(0n),
    valueMinor: bigint("value_minor", { mode: "bigint" }).notNull().default(0n),
    /** How much came in with no cost: it counts at nothing until a real cost arrives (ADR-110). */
    uncostedQuantity: bigint("uncosted_quantity", { mode: "bigint" }).notNull().default(0n),
    negativeSince: timestamp("negative_since", { withTimezone: true }),
    lastMovementAt: timestamp("last_movement_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.branchId, table.productId] }),
    index("stock_balances_business_updated_idx").on(table.tenantId, table.businessId, table.updatedAt),
    foreignKey({
      name: "stock_balances_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "stock_balances_product_fk",
      columns: [table.tenantId, table.businessId, table.productId],
      foreignColumns: [products.tenantId, products.businessId, products.id],
    }),
  ],
);

export const stockCounts = pgTable(
  "stock_counts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    countedQuantity: bigint("counted_quantity", { mode: "bigint" }).notNull(),
    systemQuantity: bigint("system_quantity", { mode: "bigint" }).notNull(),
    difference: bigint("difference", { mode: "bigint" }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    note: varchar("note", { length: 240 }),
    decisionNote: varchar("decision_note", { length: 240 }),
    countedBy: uuid("counted_by"),
    countedMembershipId: uuid("counted_membership_id"),
    deviceId: uuid("device_id"),
    countedAt: timestamp("counted_at", { withTimezone: true }).notNull(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    movementId: uuid("movement_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("stock_counts_branch_status_idx").on(table.tenantId, table.branchId, table.status, table.countedAt),
    foreignKey({
      name: "stock_counts_branch_fk",
      columns: [table.tenantId, table.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "stock_counts_product_fk",
      columns: [table.tenantId, table.businessId, table.productId],
      foreignColumns: [products.tenantId, products.businessId, products.id],
    }),
  ],
);

export const sales = pgTable(
  "sales",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    customerId: uuid("customer_id"),
    saleNumber: varchar("sale_number", { length: 24 }),
    provisionalNumber: varchar("provisional_number", { length: 24 }),
    externalRef: varchar("external_ref", { length: 64 }),
    status: varchar("status", { length: 20 }).notNull().default("completed"),
    historyOnly: boolean("history_only").notNull().default(false),
    /** ADR-092: the online order this sale was made from (Bukzora Online). */
    onlineOrderId: uuid("online_order_id"),
    source: varchar("source", { length: 10 }).notNull().default("pos"),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    subtotalMinor: bigint("subtotal_minor", { mode: "bigint" }).notNull(),
    discountMinor: bigint("discount_minor", { mode: "bigint" }).notNull().default(0n),
    totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
    paidMinor: bigint("paid_minor", { mode: "bigint" }).notNull(),
    balanceMinor: bigint("balance_minor", { mode: "bigint" }).notNull(),
    returnedMinor: bigint("returned_minor", { mode: "bigint" }).notNull().default(0n),
    returnedOffBalanceMinor: bigint("returned_off_balance_minor", { mode: "bigint" }).notNull().default(0n),
    note: varchar("note", { length: 240 }),
    receiptToken: varchar("receipt_token", { length: 64 }).notNull(),
    journalEntryId: uuid("journal_entry_id"),
    soldAt: timestamp("sold_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    actorType: varchar("actor_type", { length: 16 }).notNull().default("HUMAN"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 240 }),
    invoiceNumber: varchar("invoice_number", { length: 20 }),
    requestedPayment: varchar("requested_payment", { length: 10 }),
    dueDate: date("due_date", { mode: "string" }),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    collectedBy: uuid("collected_by"),
    collectedMembershipId: uuid("collected_membership_id"),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releasedBy: uuid("released_by"),
    releasedMembershipId: uuid("released_membership_id"),
    /** The price list the sale was priced from, if any (migration 0042). */
    priceListId: uuid("price_list_id"),
  },
  (table) => [
    uniqueIndex("sales_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("sales_tenant_business_id_key").on(table.tenantId, table.businessId, table.id),
    index("sales_branch_sold_idx").on(table.tenantId, table.branchId, table.soldAt),
    foreignKey({ name: "sales_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "sales_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
    foreignKey({ name: "sales_customer_fk", columns: [table.tenantId, table.customerId], foreignColumns: [customers.tenantId, customers.id] }),
  ],
);

export const saleLines = pgTable(
  "sale_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    lineNo: smallint("line_no").notNull(),
    productId: uuid("product_id"),
    description: varchar("description", { length: 160 }).notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull(),
    discountMinor: bigint("discount_minor", { mode: "bigint" }).notNull().default(0n),
    lineTotalMinor: bigint("line_total_minor", { mode: "bigint" }).notNull(),
    /** product, quick, service or amount (ADR-069). A snapshot of what the line was when it was sold (ADR-049). */
    lineKind: varchar("line_kind", { length: 16 }).notNull().default("product"),
    /** Set on a live sale when the typed name is close to one product. The line stays typed (migration 0045, ADR-052). */
    possibleProductId: uuid("possible_product_id"),
    costMinor: bigint("cost_minor", { mode: "bigint" }),
    stockMovementId: uuid("stock_movement_id"),
  },
  (table) => [
    uniqueIndex("sale_lines_sale_line_key").on(table.saleId, table.lineNo),
    foreignKey({ name: "sale_lines_sale_fk", columns: [table.tenantId, table.businessId, table.saleId], foreignColumns: [sales.tenantId, sales.businessId, sales.id] }),
    foreignKey({ name: "sale_lines_product_fk", columns: [table.tenantId, table.businessId, table.productId], foreignColumns: [products.tenantId, products.businessId, products.id] }),
    foreignKey({ name: "sale_lines_possible_product_fk", columns: [table.tenantId, table.businessId, table.possibleProductId], foreignColumns: [products.tenantId, products.businessId, products.id] }),
  ],
);

export const salePayments = pgTable(
  "sale_payments",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    method: varchar("method", { length: 10 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    reference: varchar("reference", { length: 64 }),
    // Transfers wait for someone who can see the bank (ADR-031).
    confirmation: varchar("confirmation", { length: 12 }).notNull().default("confirmed"),
    confirmedVia: varchar("confirmed_via", { length: 16 }),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmationEntryId: uuid("confirmation_entry_id"),
    notReceivedAs: varchar("not_received_as", { length: 8 }),
    confirmationNote: varchar("confirmation_note", { length: 240 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("sale_payments_sale_idx").on(table.tenantId, table.saleId),
    foreignKey({ name: "sale_payments_sale_fk", columns: [table.tenantId, table.businessId, table.saleId], foreignColumns: [sales.tenantId, sales.businessId, sales.id] }),
  ],
);

export const customerPayments = pgTable(
  "customer_payments",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    paymentNumber: varchar("payment_number", { length: 20 }).notNull(),
    method: varchar("method", { length: 10 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    reference: varchar("reference", { length: 80 }),
    note: varchar("note", { length: 240 }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("recorded"),
    // Transfers wait for someone who can see the bank (ADR-031).
    confirmation: varchar("confirmation", { length: 12 }).notNull().default("confirmed"),
    confirmedVia: varchar("confirmed_via", { length: 16 }),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmationEntryId: uuid("confirmation_entry_id"),
    confirmationNote: varchar("confirmation_note", { length: 240 }),
    journalEntryId: uuid("journal_entry_id"),
    receiptToken: varchar("receipt_token", { length: 64 }).notNull(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 240 }),
    /** A deposit taken on a job before it was finished (ADR-035). */
    jobId: uuid("job_id"),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    actorType: varchar("actor_type", { length: 20 }).notNull().default("HUMAN"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("customer_payments_tenant_id_id_key").on(table.tenantId, table.id),
    uniqueIndex("customer_payments_number_key").on(table.tenantId, table.businessId, table.paymentNumber),
    uniqueIndex("customer_payments_receipt_token_key").on(table.receiptToken),
    index("customer_payments_customer_idx").on(table.tenantId, table.customerId, table.receivedAt),
    foreignKey({ name: "customer_payments_customer_fk", columns: [table.tenantId, table.customerId], foreignColumns: [customers.tenantId, customers.id] }),
    foreignKey({ name: "customer_payments_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  ],
);

export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("payment_allocations_sale_idx").on(table.tenantId, table.saleId),
    index("payment_allocations_payment_idx").on(table.tenantId, table.paymentId),
    foreignKey({ name: "payment_allocations_payment_fk", columns: [table.tenantId, table.paymentId], foreignColumns: [customerPayments.tenantId, customerPayments.id] }),
    foreignKey({ name: "payment_allocations_sale_fk", columns: [table.tenantId, table.saleId], foreignColumns: [sales.tenantId, sales.id] }),
  ],
);

export const statementImports = pgTable(
  "statement_imports",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    accountLabel: varchar("account_label", { length: 80 }).notNull(),
    source: varchar("source", { length: 10 }).notNull().default("file"),
    linesNew: integer("lines_new").notNull().default(0),
    linesDuplicate: integer("lines_duplicate").notNull().default(0),
    linesOutSkipped: integer("lines_out_skipped").notNull().default(0),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("statement_imports_tenant_id_id_key").on(table.tenantId, table.id)],
);

export const statementRules = pgTable(
  "statement_rules",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    pattern: varchar("pattern", { length: 80 }).notNull(),
    target: jsonb("target").$type<Record<string, unknown>>().notNull(),
    timesUsed: integer("times_used").notNull().default(0),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("statement_rules_tenant_id_id_key").on(table.tenantId, table.id), uniqueIndex("statement_rules_pattern_key").on(table.tenantId, table.businessId, table.pattern)],
);

export const statementLines = pgTable(
  "statement_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    importId: uuid("import_id").notNull(),
    accountLabel: varchar("account_label", { length: 80 }).notNull(),
    txnDate: date("txn_date", { mode: "string" }).notNull(),
    description: varchar("description", { length: 300 }).notNull().default(""),
    reference: varchar("reference", { length: 120 }),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("open"),
    matchKind: varchar("match_kind", { length: 20 }),
    matchDetail: varchar("match_detail", { length: 40 }),
    salePaymentId: uuid("sale_payment_id"),
    customerPaymentId: uuid("customer_payment_id"),
    createdPayment: boolean("created_payment").notNull().default(false),
    customerId: uuid("customer_id"),
    journalEntryId: uuid("journal_entry_id"),
    ruleId: uuid("rule_id"),
    autoMatched: boolean("auto_matched").notNull().default(false),
    note: varchar("note", { length: 200 }),
    matchedBy: uuid("matched_by"),
    matchedAt: timestamp("matched_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("statement_lines_fingerprint_key").on(table.tenantId, table.businessId, table.fingerprint),
    index("statement_lines_inbox_idx").on(table.tenantId, table.businessId, table.status, table.txnDate),
    foreignKey({ name: "statement_lines_import_fk", columns: [table.tenantId, table.importId], foreignColumns: [statementImports.tenantId, statementImports.id] }),
  ],
);

export const saleComments = pgTable(
  "sale_comments",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    userId: uuid("user_id"),
    membershipId: uuid("membership_id"),
    role: varchar("role", { length: 24 }),
    kind: varchar("kind", { length: 12 }).notNull().default("comment"),
    body: varchar("body", { length: 500 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("sale_comments_sale_idx").on(table.tenantId, table.saleId, table.createdAt),
    foreignKey({ name: "sale_comments_sale_fk", columns: [table.tenantId, table.businessId, table.saleId], foreignColumns: [sales.tenantId, sales.businessId, sales.id] }),
  ],
);

export const aiUsage = pgTable(
  "ai_usage",
  {
    tenantId: uuid("tenant_id").notNull(),
    /** Reads are counted per shop (ADR-033). */
    branchId: uuid("branch_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    captures: integer("captures").notNull().default(0),
    inputBytes: bigint("input_bytes", { mode: "bigint" }).notNull().default(0n),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.branchId, table.day] })],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    saleId: uuid("sale_id"),
    actorName: varchar("actor_name", { length: 160 }),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** When its phone alert was handled (ADR-083). */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
  },
  (table) => [
    index("notifications_inbox_idx").on(table.tenantId, table.membershipId, table.createdAt),
    foreignKey({ name: "notifications_membership_fk", columns: [table.tenantId, table.membershipId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ name: "notifications_sale_fk", columns: [table.tenantId, table.saleId], foreignColumns: [sales.tenantId, sales.id] }),
  ],
);

/** A phone (browser) that turned on alerts (ADR-083). The endpoint is never shown back. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    userId: uuid("user_id").notNull(),
    endpoint: varchar("endpoint", { length: 1000 }).notNull(),
    p256dh: varchar("p256dh", { length: 100 }).notNull(),
    auth: varchar("auth", { length: 32 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("push_subscriptions_endpoint_key").on(table.endpoint),
    index("push_subscriptions_member_idx").on(table.tenantId, table.membershipId),
    foreignKey({ name: "push_subscriptions_membership_fk", columns: [table.tenantId, table.membershipId], foreignColumns: [memberships.tenantId, memberships.id] }).onDelete("cascade"),
  ],
);

/** A sale.create the server refused. The phone does not delete it until this row exists (ADR-050). */
export const syncProblems = pgTable(
  "sync_problems",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id"),
    branchId: uuid("branch_id"),
    membershipId: uuid("membership_id").notNull(),
    deviceId: uuid("device_id"),
    operationId: uuid("operation_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    errorCode: varchar("error_code", { length: 64 }).notNull(),
    errorMessage: varchar("error_message", { length: 400 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by"),
    resolution: varchar("resolution", { length: 16 }),
    reason: varchar("reason", { length: 240 }),
  },
  (table) => [
    uniqueIndex("sync_problems_operation_key").on(table.tenantId, table.operationId),
    index("sync_problems_open_idx").on(table.tenantId, table.businessId, table.createdAt),
    foreignKey({ name: "sync_problems_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "sync_problems_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
    foreignKey({ name: "sync_problems_membership_fk", columns: [table.tenantId, table.membershipId], foreignColumns: [memberships.tenantId, memberships.id] }),
  ],
);

/** Binary column: postgres.js returns a Buffer, PGlite a Uint8Array; both become a Buffer. */
const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => value,
  fromDriver: (value) => Buffer.from(value),
});

/** Up to 5 photos a product (migration 0031, ADR-033), shown in the order of `position`, 0 first. */
export const productPhotos = pgTable(
  "product_photos",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    productId: uuid("product_id").notNull(),
    position: smallint("position").notNull(),
    contentType: varchar("content_type", { length: 20 }).notNull(),
    data: bytea("data").notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: char("sha256", { length: 64 }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("product_photos_product_idx").on(table.tenantId, table.productId, table.position)],
);

/** The company logo (migration 0022, ADR-021). One per organization. */
export const organizationLogos = pgTable("organization_logos", {
  tenantId: uuid("tenant_id").primaryKey(),
  contentType: varchar("content_type", { length: 20 }).notNull(),
  data: bytea("data").notNull(),
  byteSize: integer("byte_size").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  sha256: char("sha256", { length: 64 }).notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every change to a business's lifecycle (migration 0054, ADR-071). Append-only: a trigger refuses updates and deletes. */
export const businessLifecycleEvents = pgTable("business_lifecycle_events", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  field: varchar("field", { length: 24 }).$type<"bizora_hold">().notNull(),
  fromValue: varchar("from_value", { length: 16 }).notNull(),
  toValue: varchar("to_value", { length: 16 }).notNull(),
  reasonCode: varchar("reason_code", { length: 24 }),
  note: varchar("note", { length: 500 }).notNull(),
  caseRef: varchar("case_ref", { length: 64 }),
  reviewOn: date("review_on", { mode: "string" }),
  actorStaffId: uuid("actor_staff_id"),
  actorStaffEmail: varchar("actor_staff_email", { length: 320 }),
  actorUserId: uuid("actor_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A shop's expenses for a day or a month, confirmed complete (ADR-075). Undone, never deleted, when an expense is added later. */
export const expenseConfirmations = pgTable(
  "expense_confirmations",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    period: varchar("period", { length: 5 }).$type<"day" | "month">().notNull(),
    periodStart: date("period_start", { mode: "string" }).notNull(),
    periodEnd: date("period_end", { mode: "string" }).notNull(),
    hadExpenses: boolean("had_expenses").notNull(),
    confirmedBy: uuid("confirmed_by").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneByExpenseId: uuid("undone_by_expense_id"),
  },
  (table) => [index("expense_confirmations_lookup_idx").on(table.tenantId, table.businessId, table.periodStart, table.periodEnd)],
);

/** The shop's official payment account, one row per set, change or removal (ADR-142, migration 0098). */
export const onlinePaymentAccounts = pgTable("online_payment_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  removal: boolean("removal").notNull().default(false),
  bankName: varchar("bank_name", { length: 120 }),
  accountName: varchar("account_name", { length: 160 }),
  accountNumber: varchar("account_number", { length: 34 }),
  showsFrom: timestamp("shows_from", { withTimezone: true }).notNull(),
  setByUserId: uuid("set_by_user_id").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledByUserId: uuid("cancelled_by_user_id"),
});

/** Bukzora Online storefront settings, one row per business (migration 0057, ADR-078). */
export const onlineSettings = pgTable(
  "online_settings",
  {
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    published: boolean("published").notNull().default(false),
    headline: varchar("headline", { length: 160 }),
    whatsappE164: varchar("whatsapp_e164", { length: 20 }),
    hoursText: varchar("hours_text", { length: 280 }),
    showPhone: boolean("show_phone").notNull().default(true),
    showOnGoogle: boolean("show_on_google").notNull().default(false),
    showPrices: boolean("show_prices").notNull().default(true),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    takenDownAt: timestamp("taken_down_at", { withTimezone: true }),
    takenDownReason: varchar("taken_down_reason", { length: 500 }),
    takenDownBy: uuid("taken_down_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by"),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.businessId] })],
);

/** One item shown on a Bukzora Online storefront: a product or service, or a remembered typed item (ADR-078). */
/** Up to 6 welcome-page photos per storefront (ADR-079). */
export const onlineHomePhotos = pgTable(
  "online_home_photos",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    position: smallint("position").notNull(),
    contentType: varchar("content_type", { length: 20 }).notNull(),
    data: bytea("data").notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: char("sha256", { length: 64 }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("online_home_photos_business_idx").on(table.tenantId, table.businessId, table.position)],
);

/** Enquiries sent from a storefront (ADR-080). Kept 12 months. */
export const onlineEnquiries = pgTable(
  "online_enquiries",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    listingId: uuid("listing_id"),
    itemName: varchar("item_name", { length: 200 }),
    name: varchar("name", { length: 120 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }).notNull(),
    location: varchar("location", { length: 200 }),
    comment: varchar("comment", { length: 1000 }),
    status: varchar("status", { length: 16 }).notNull().default("new"),
    handledBy: uuid("handled_by"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    customerId: uuid("customer_id"),
    via: varchar("via", { length: 16 }),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("online_enquiries_list_idx").on(table.tenantId, table.businessId, table.status, table.createdAt),
    index("online_enquiries_phone_idx").on(table.tenantId, table.businessId, table.phoneE164, table.createdAt),
  ],
);

/** ADR-092: orders from a storefront, sent on WhatsApp and saved with a number, then made into sales. */
export const onlineOrders = pgTable(
  "online_orders",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    number: integer("number").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }).notNull(),
    lines: jsonb("lines").$type<OnlineOrderLineRecord[]>().notNull(),
    totalMinor: bigint("total_minor", { mode: "bigint" }),
    currency: char("currency", { length: 3 }).notNull(),
    via: varchar("via", { length: 16 }),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    saleId: uuid("sale_id"),
    handledBy: uuid("handled_by"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("online_orders_list_idx").on(table.tenantId, table.businessId, table.status, table.createdAt),
    index("online_orders_phone_idx").on(table.tenantId, table.businessId, table.phoneE164, table.createdAt),
    uniqueIndex("online_orders_number_uq").on(table.tenantId, table.businessId, table.number),
  ],
);

/** One item of an online order, as the customer chose it. Quantities are whole numbers; prices are minor units. */
export type OnlineOrderLineRecord = {
  listingId: string;
  productId: string | null;
  savedItemId: string | null;
  name: string;
  unit: string;
  quantity: number;
  priceMinor: string | null;
};

export const onlineListings = pgTable(
  "online_listings",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    productId: uuid("product_id"),
    savedItemId: uuid("saved_item_id"),
    slug: varchar("slug", { length: 80 }).notNull(),
    category: varchar("category", { length: 60 }),
    description: varchar("description", { length: 1000 }),
    priceMode: varchar("price_mode", { length: 8 }).$type<"price" | "request" | "hidden">().notNull().default("price"),
    availabilityMode: varchar("availability_mode", { length: 8 }).$type<"stock" | "contact">().notNull().default("stock"),
    featured: boolean("featured").notNull().default(false),
    newUntil: date("new_until", { mode: "string" }),
    promoText: varchar("promo_text", { length: 80 }),
    promoFrom: date("promo_from", { mode: "string" }),
    promoTo: date("promo_to", { mode: "string" }),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by"),
  },
  (table) => [index("online_listings_business_idx").on(table.tenantId, table.businessId, table.position)],
);

export const schema = {
  addresses,
  organizations,
  users,
  businesses,
  branches,
  countries,
  subdivisions,
  memberships,
  permissions,
  rolePermissions,
  countryPacks,
  industryPacks,
  invitations,
  sessions,
  auditEvents,
  userIdentities,
  authTokens,
  customers,
  customerNotes,
  customerFollowups,
  shopDevices,
  staffCredentials,
  staffPinAttempts,
  plans,
  organizationPlans,
  idempotencyKeys,
  documentSequences,
  ledgerAccounts,
  ledgerPeriods,
  journalEntries,
  journalLines,
  products,
  productUnits,
  savedItems,
  itemAliases,
  businessUnits,
  costEstimates,
  stockMovements,
  stockBalances,
  stockCounts,
  sales,
  saleLines,
  salePayments,
  saleComments,
  notifications,
  syncProblems,
  aiUsage,
  customerPayments,
  paymentAllocations,
  statementImports,
  statementRules,
  statementLines,
  organizationLogos,
  businessLifecycleEvents,
  expenseConfirmations,
  onlineSettings,
  onlineListings,
  onlineHomePhotos,
  onlineEnquiries,
  pushSubscriptions,
};

export type DatabaseSchema = typeof schema;

/** Sprint 7b (ADR-028): what was paid for running the business. */
export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    accountId: uuid("account_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    paidFrom: varchar("paid_from", { length: 10 }).notNull(),
    expenseDate: date("expense_date").notNull(),
    payee: varchar("payee", { length: 120 }),
    note: varchar("note", { length: 240 }),
    status: varchar("status", { length: 20 }).notNull(),
    journalEntryId: uuid("journal_entry_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 240 }),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("expenses_tenant_id_id_key").on(table.tenantId, table.id),
    index("expenses_day_idx").on(table.tenantId, table.businessId, table.expenseDate),
    foreignKey({ name: "expenses_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "expenses_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
    foreignKey({
      name: "expenses_account_fk",
      columns: [table.tenantId, table.businessId, table.accountId],
      foreignColumns: [ledgerAccounts.tenantId, ledgerAccounts.businessId, ledgerAccounts.id],
    }),
  ],
);

/** Sprint 7b: the owner's money in and out, and cash moved between a drawer and the bank. */
export const moneyMovements = pgTable(
  "money_movements",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    feeMinor: bigint("fee_minor", { mode: "bigint" }).notNull().default(0n),
    feePaidBy: varchar("fee_paid_by", { length: 8 }).$type<"pos" | "cash">(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    movementDate: date("movement_date").notNull(),
    note: varchar("note", { length: 240 }),
    status: varchar("status", { length: 10 }).notNull().default("recorded"),
    journalEntryId: uuid("journal_entry_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 240 }),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("money_movements_tenant_id_id_key").on(table.tenantId, table.id),
    index("money_movements_day_idx").on(table.tenantId, table.businessId, table.movementDate),
    foreignKey({ name: "money_movements_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "money_movements_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  ],
);

/** Sprint 7b: a count of a shop's drawer; the difference from what was expected is posted. */
export const cashCounts = pgTable(
  "cash_counts",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    countDate: date("count_date").notNull(),
    expectedMinor: bigint("expected_minor", { mode: "bigint" }).notNull(),
    countedMinor: bigint("counted_minor", { mode: "bigint" }).notNull(),
    differenceMinor: bigint("difference_minor", { mode: "bigint" }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    note: varchar("note", { length: 240 }),
    journalEntryId: uuid("journal_entry_id"),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("cash_counts_tenant_id_id_key").on(table.tenantId, table.id),
    index("cash_counts_branch_idx").on(table.tenantId, table.branchId, table.createdAt),
    foreignKey({ name: "cash_counts_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "cash_counts_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  ],
);

/** Sprint 7c (ADR-029): who the business buys from. */
export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    phoneE164: varchar("phone_e164", { length: 20 }),
    notes: varchar("notes", { length: 240 }),
    unnamed: boolean("unnamed").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("suppliers_tenant_id_id_key").on(table.tenantId, table.id),
    foreignKey({ name: "suppliers_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
  ],
);

/** Sprint 7c: what a supplier is owed, line by line. */
export const supplierEntries = pgTable(
  "supplier_entries",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    branchId: uuid("branch_id"),
    kind: varchar("kind", { length: 10 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    entryDate: date("entry_date").notNull(),
    payBy: date("pay_by"),
    paidFrom: varchar("paid_from", { length: 10 }),
    stockMovementId: uuid("stock_movement_id"),
    note: varchar("note", { length: 240 }),
    status: varchar("status", { length: 10 }).notNull().default("recorded"),
    journalEntryId: uuid("journal_entry_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by"),
    voidReason: varchar("void_reason", { length: 240 }),
    createdBy: uuid("created_by"),
    membershipId: uuid("membership_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("supplier_entries_tenant_id_id_key").on(table.tenantId, table.id),
    index("supplier_entries_supplier_idx").on(table.tenantId, table.supplierId, table.entryDate),
    foreignKey({ name: "supplier_entries_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "supplier_entries_supplier_fk", columns: [table.tenantId, table.supplierId], foreignColumns: [suppliers.tenantId, suppliers.id] }),
  ],
);

/** Sprint 7d (ADR-030): goods a customer brought back from a sale. Append-only. */
export const saleReturns = pgTable(
  "sale_returns",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    customerId: uuid("customer_id"),
    returnNumber: varchar("return_number", { length: 24 }).notNull(),
    totalMinor: bigint("total_minor", { mode: "bigint" }).notNull(),
    offBalanceMinor: bigint("off_balance_minor", { mode: "bigint" }).notNull().default(0n),
    refundMinor: bigint("refund_minor", { mode: "bigint" }).notNull().default(0n),
    refundMethod: varchar("refund_method", { length: 10 }),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    reason: varchar("reason", { length: 240 }).notNull(),
    journalEntryId: uuid("journal_entry_id"),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    deviceId: uuid("device_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("sale_returns_tenant_id_id_key").on(table.tenantId, table.id),
    index("sale_returns_sale_idx").on(table.tenantId, table.saleId),
    foreignKey({ name: "sale_returns_business_fk", columns: [table.tenantId, table.businessId], foreignColumns: [businesses.tenantId, businesses.id] }),
    foreignKey({ name: "sale_returns_branch_fk", columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  ],
);

export const saleReturnLines = pgTable(
  "sale_return_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    returnId: uuid("return_id").notNull(),
    saleLineId: uuid("sale_line_id").notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    costMinor: bigint("cost_minor", { mode: "bigint" }).notNull().default(0n),
    backToStock: boolean("back_to_stock").notNull(),
    stockMovementId: uuid("stock_movement_id"),
  },
  (table) => [
    index("sale_return_lines_line_idx").on(table.tenantId, table.saleLineId),
    foreignKey({ name: "sale_return_lines_return_fk", columns: [table.tenantId, table.returnId], foreignColumns: [saleReturns.tenantId, saleReturns.id] }),
  ],
);

/** Owner's permission for one person to work outside the opening hours until a set time (ADR-034). */
export const workPermits = pgTable(
  "work_permits",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    note: varchar("note", { length: 240 }),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
  },
  (table) => [index("work_permits_membership_idx").on(table.tenantId, table.membershipId, table.endsAt)],
);

/** Transfers between branches with a lifecycle (migration 0041, ADR-047). */
export const stockTransfers = pgTable(
  "stock_transfers",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    fromBranchId: uuid("from_branch_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    status: varchar("status", { length: 12 }).$type<"requested" | "approved" | "dispatched" | "received" | "cancelled">().notNull(),
    documentNumber: varchar("document_number", { length: 24 }),
    note: varchar("note", { length: 240 }),
    requestedBy: uuid("requested_by"),
    requestedMembershipId: uuid("requested_membership_id"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    dispatchedBy: uuid("dispatched_by"),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    receivedBy: uuid("received_by"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    receiveNote: varchar("receive_note", { length: 240 }),
    cancelledBy: uuid("cancelled_by"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: varchar("cancel_reason", { length: 240 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("stock_transfers_tenant_business_id_key").on(table.tenantId, table.businessId, table.id)],
);

export const stockTransferLines = pgTable(
  "stock_transfer_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    lineNo: smallint("line_no").notNull(),
    productId: uuid("product_id").notNull(),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    valueMinor: bigint("value_minor", { mode: "bigint" }),
    receivedQuantity: bigint("received_quantity", { mode: "bigint" }),
    outMovementId: uuid("out_movement_id"),
    inMovementId: uuid("in_movement_id"),
    shortMovementId: uuid("short_movement_id"),
  },
  (table) => [uniqueIndex("stock_transfer_lines_line_key").on(table.transferId, table.lineNo)],
);

/** Count sessions: many products counted in one place, posted together (migration 0041, ADR-047). */
export const stockCountSessions = pgTable(
  "stock_count_sessions",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    status: varchar("status", { length: 12 }).$type<"draft" | "counting" | "submitted" | "approved" | "posted" | "cancelled">().notNull().default("counting"),
    name: varchar("name", { length: 80 }).notNull(),
    note: varchar("note", { length: 240 }),
    createdBy: uuid("created_by"),
    createdMembershipId: uuid("created_membership_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    submittedBy: uuid("submitted_by"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    decisionNote: varchar("decision_note", { length: 240 }),
    cancelledBy: uuid("cancelled_by"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("stock_count_sessions_tenant_business_id_key").on(table.tenantId, table.businessId, table.id)],
);

export const stockCountSessionLines = pgTable(
  "stock_count_session_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    productId: uuid("product_id").notNull(),
    systemQuantity: bigint("system_quantity", { mode: "bigint" }).notNull(),
    countedQuantity: bigint("counted_quantity", { mode: "bigint" }).notNull(),
    difference: bigint("difference", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    reason: varchar("reason", { length: 20 }),
    note: varchar("note", { length: 240 }),
    countedBy: uuid("counted_by"),
    countedMembershipId: uuid("counted_membership_id"),
    deviceId: uuid("device_id"),
    countedAt: timestamp("counted_at", { withTimezone: true }).notNull(),
    movementId: uuid("movement_id"),
  },
  (table) => [uniqueIndex("stock_count_session_lines_product_key").on(table.sessionId, table.productId)],
);

/** Price lists and their prices (migration 0042, ADR-048). */
export const priceLists = pgTable(
  "price_lists",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    name: varchar("name", { length: 60 }).notNull(),
    nameKey: varchar("name_key", { length: 60 }).notNull(),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    branchId: uuid("branch_id"),
    active: boolean("active").notNull().default(true),
    staffCanChoose: boolean("staff_can_choose").notNull().default(false),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (table) => [uniqueIndex("price_lists_tenant_business_id_key").on(table.tenantId, table.businessId, table.id)],
);

export const priceListPrices = pgTable(
  "price_list_prices",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    priceListId: uuid("price_list_id").notNull(),
    productId: uuid("product_id").notNull(),
    unitCode: varchar("unit_code", { length: 16 }).notNull(),
    minQuantity: bigint("min_quantity", { mode: "bigint" }).notNull().default(1000n),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }),
    effectiveTo: date("effective_to", { mode: "string" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by"),
  },
  (table) => [index("price_list_prices_product_idx").on(table.tenantId, table.productId)],
);

/** Which suppliers sell a product, with their code, last cost and terms (migration 0042, ADR-048). */
export const supplierProducts = pgTable(
  "supplier_products",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    supplierId: uuid("supplier_id").notNull(),
    productId: uuid("product_id").notNull(),
    supplierSku: varchar("supplier_sku", { length: 64 }),
    lastCostMinor: bigint("last_cost_minor", { mode: "bigint" }),
    currencyCode: char("currency_code", { length: 3 }).notNull(),
    preferred: boolean("preferred").notNull().default(false),
    leadTimeDays: integer("lead_time_days"),
    minimumOrderQuantity: bigint("minimum_order_quantity", { mode: "bigint" }),
    purchaseUnit: varchar("purchase_unit", { length: 16 }),
    lastReceivedAt: timestamp("last_received_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by"),
  },
  (table) => [uniqueIndex("supplier_products_key").on(table.tenantId, table.supplierId, table.productId)],
);

/** Reorder rules: minimum, target, maximum, usual supplier and lead time, for every shop or one (migration 0051, ADR-063). */
export const reorderRules = pgTable("reorder_rules", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  productId: uuid("product_id").notNull(),
  branchId: uuid("branch_id"),
  reorderPoint: bigint("reorder_point", { mode: "bigint" }),
  minQuantity: bigint("min_quantity", { mode: "bigint" }),
  targetQuantity: bigint("target_quantity", { mode: "bigint" }),
  maxQuantity: bigint("max_quantity", { mode: "bigint" }),
  leadTimeDays: integer("lead_time_days"),
  preferredSupplierId: uuid("preferred_supplier_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

/** A delivery of several products with charges spread over them (migration 0042, ADR-048). */
export const stockReceipts = pgTable("stock_receipts", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  supplierId: uuid("supplier_id"),
  documentNumber: varchar("document_number", { length: 24 }),
  goodsMinor: bigint("goods_minor", { mode: "bigint" }).notNull(),
  chargesMinor: bigint("charges_minor", { mode: "bigint" }).notNull().default(0n),
  charges: jsonb("charges").$type<{ kind: string; amountMinor: string; paidFrom: string }[]>().notNull().default([]),
  note: varchar("note", { length: 240 }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Product attributes and their values on variants (migration 0048, ADR-060). */
export const attributeDefinitions = pgTable("attribute_definitions", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  nameKey: varchar("name_key", { length: 60 }).notNull(),
  kind: varchar("kind", { length: 12 }).notNull(),
  unit: varchar("unit", { length: 16 }),
  position: integer("position").notNull().default(0),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

export const attributeOptions = pgTable("attribute_options", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  attributeId: uuid("attribute_id").notNull(),
  value: varchar("value", { length: 60 }).notNull(),
  valueKey: varchar("value_key", { length: 60 }).notNull(),
  position: integer("position").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const variantAttributeValues = pgTable("variant_attribute_values", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  productId: uuid("product_id").notNull(),
  attributeId: uuid("attribute_id").notNull(),
  optionId: uuid("option_id"),
  textValue: varchar("text_value", { length: 120 }),
  numberValue: numeric("number_value", { precision: 18, scale: 4 }),
  boolValue: boolean("bool_value"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

/** Batches (lots) with expiry dates, and which batches each movement used (migration 0049, ADR-061). */
export const stockBatches = pgTable("stock_batches", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  productId: uuid("product_id").notNull(),
  batchNumber: varchar("batch_number", { length: 64 }),
  expiryDate: date("expiry_date", { mode: "string" }),
  manufacturedDate: date("manufactured_date", { mode: "string" }),
  supplierId: uuid("supplier_id"),
  quantity: bigint("quantity", { mode: "bigint" }).notNull().default(0n),
  receivedQuantity: bigint("received_quantity", { mode: "bigint" }).notNull().default(0n),
  firstReceivedAt: timestamp("first_received_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const stockMovementBatches = pgTable("stock_movement_batches", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  businessId: uuid("business_id").notNull(),
  movementId: uuid("movement_id").notNull(),
  batchId: uuid("batch_id").notNull(),
  quantity: bigint("quantity", { mode: "bigint" }).notNull(),
});

/** A store keeper's stock change waiting for a manager or owner to approve and complete it (ADR-034). */
export const stockRequests = pgTable(
  "stock_requests",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    productId: uuid("product_id").notNull(),
    kind: varchar("kind", { length: 16 }).$type<"receive" | "adjust" | "transfer" | "supplier_return">().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    summary: varchar("summary", { length: 400 }).notNull(),
    status: varchar("status", { length: 16 }).$type<"pending" | "approved" | "rejected">().notNull().default("pending"),
    requestedBy: uuid("requested_by").notNull(),
    requestedMembershipId: uuid("requested_membership_id").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: varchar("decision_note", { length: 240 }),
    resultMovementId: uuid("result_movement_id"),
  },
  (table) => [index("stock_requests_status_idx").on(table.tenantId, table.businessId, table.status, table.requestedAt)],
);

/** A job for a customer (job card, repair order, tailoring order) (ADR-035). */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    jobNumber: varchar("job_number", { length: 20 }).notNull(),
    title: varchar("title", { length: 160 }),
    problem: varchar("problem", { length: 1000 }),
    summary: varchar("summary", { length: 600 }),
    status: varchar("status", { length: 12 }).$type<"open" | "done" | "cancelled">().notNull().default("open"),
    openedOn: date("opened_on", { mode: "string" }).notNull(),
    promisedOn: date("promised_on", { mode: "string" }),
    saleId: uuid("sale_id"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    finishedBy: uuid("finished_by"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by"),
    cancelReason: varchar("cancel_reason", { length: 240 }),
    createdBy: uuid("created_by").notNull(),
    membershipId: uuid("membership_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("jobs_tenant_id_id_key").on(table.tenantId, table.id),
    index("jobs_status_idx").on(table.tenantId, table.businessId, table.status, table.openedOn),
    index("jobs_customer_idx").on(table.tenantId, table.customerId, table.openedOn),
  ],
);

export const jobLines = pgTable(
  "job_lines",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    businessId: uuid("business_id").notNull(),
    jobId: uuid("job_id").notNull(),
    lineNo: smallint("line_no").notNull(),
    kind: varchar("kind", { length: 8 }).$type<"work" | "part" | "bought" | "helper">().notNull(),
    description: varchar("description", { length: 160 }).notNull(),
    productId: uuid("product_id"),
    quantity: bigint("quantity", { mode: "bigint" }).notNull(),
    enteredQuantity: bigint("entered_quantity", { mode: "bigint" }).notNull(),
    enteredUnit: varchar("entered_unit", { length: 16 }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }).notNull().default(0n),
    lineTotalMinor: bigint("line_total_minor", { mode: "bigint" }).notNull().default(0n),
    costMinor: bigint("cost_minor", { mode: "bigint" }).notNull().default(0n),
    paidFrom: varchar("paid_from", { length: 8 }).$type<"cash" | "bank" | "owed" | null>(),
    supplier: varchar("supplier", { length: 160 }),
    stockMovementId: uuid("stock_movement_id"),
    receivedMovementId: uuid("received_movement_id"),
    journalEntryId: uuid("journal_entry_id"),
    usedOn: date("used_on", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by"),
    removeReason: varchar("remove_reason", { length: 240 }),
  },
  (table) => [uniqueIndex("job_lines_line_key").on(table.jobId, table.lineNo)],
);

/** Bukzora staff who use the Admin portal (ADR-037); not business users. */
export const adminStaff = pgTable("admin_staff", {
  id: uuid("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  roles: text("roles").array().notNull().default(sql`'{}'::text[]`),
  status: varchar("status", { length: 12 }).$type<"active" | "removed">().notNull().default("active"),
  googleSubject: varchar("google_subject", { length: 255 }),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by"),
});

export const adminSessions = pgTable("admin_sessions", {
  id: uuid("id").primaryKey(),
  staffId: uuid("staff_id").notNull(),
  tokenHash: char("token_hash", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  ip: varchar("ip", { length: 64 }),
  userAgent: varchar("user_agent", { length: 512 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const adminAudit = pgTable("admin_audit", {
  id: uuid("id").primaryKey(),
  staffId: uuid("staff_id"),
  staffEmail: varchar("staff_email", { length: 320 }).notNull(),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 32 }),
  targetId: uuid("target_id"),
  tenantId: uuid("tenant_id"),
  reason: varchar("reason", { length: 500 }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  ip: varchar("ip", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A support case (ADR-085): opened by a trader's report or by Bukzora staff. */
export const supportCases = pgTable("support_cases", {
  id: uuid("id").primaryKey(),
  // A short number for people (C-1042); the database gives it.
  number: bigint("number", { mode: "number" }).notNull().default(sql`nextval('support_cases_number_seq')`),
  /** The business, or (for My Books, ADR-130) null with userId set: exactly one. */
  tenantId: uuid("tenant_id"),
  userId: uuid("user_id"),
  title: varchar("title", { length: 160 }).notNull(),
  status: varchar("status", { length: 10 }).$type<"open" | "waiting" | "solved">().notNull().default("open"),
  source: varchar("source", { length: 10 }).$type<"report" | "staff">().notNull(),
  ownerStaffId: uuid("owner_staff_id"),
  openedByStaffId: uuid("opened_by_staff_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  solvedAt: timestamp("solved_at", { withTimezone: true }),
});

/** What a trader reported, with what the app knew (ADR-085). */
export const supportReports = pgTable("support_reports", {
  id: uuid("id").primaryKey(),
  /** Null for a person writing from My Books (ADR-130), with membershipId. */
  tenantId: uuid("tenant_id"),
  caseId: uuid("case_id").notNull(),
  membershipId: uuid("membership_id"),
  userId: uuid("user_id").notNull(),
  branchId: uuid("branch_id"),
  kind: varchar("kind", { length: 10 }).$type<"problem" | "idea">().notNull(),
  message: text("message").notNull(),
  page: varchar("page", { length: 200 }),
  appVersion: varchar("app_version", { length: 40 }),
  userAgent: varchar("user_agent", { length: 300 }),
  online: boolean("online"),
  waitingOffline: integer("waiting_offline"),
  supportCode: varchar("support_code", { length: 60 }),
  screenshot: bytea("screenshot"),
  screenshotType: varchar("screenshot_type", { length: 20 }),
  screenshotBytes: integer("screenshot_bytes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Notes by Bukzora staff on a case or a business; a reply also reaches the trader (ADR-085). */
export const supportNotes = pgTable("support_notes", {
  id: uuid("id").primaryKey(),
  /** Null on a person's case (ADR-130). */
  tenantId: uuid("tenant_id"),
  caseId: uuid("case_id"),
  authorStaffId: uuid("author_staff_id").notNull(),
  body: text("body").notNull(),
  toTrader: boolean("to_trader").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const businessTags = pgTable("business_tags", {
  tenantId: uuid("tenant_id").notNull(),
  tag: varchar("tag", { length: 40 }).notNull(),
  addedBy: uuid("added_by"),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.tenantId, table.tag] })]);

/** An error answer, under the support code people see (ADR-086). Kept 30 days. */
export const errorEvents = pgTable("error_events", {
  id: uuid("id").primaryKey(),
  code: char("code", { length: 8 }).notNull(),
  correlationId: varchar("correlation_id", { length: 80 }).notNull(),
  status: smallint("status").notNull(),
  errorCode: varchar("error_code", { length: 60 }).notNull(),
  message: varchar("message", { length: 500 }).notNull(),
  method: varchar("method", { length: 8 }).notNull(),
  path: varchar("path", { length: 200 }).notNull(),
  tenantId: uuid("tenant_id"),
  userId: uuid("user_id"),
  userAgent: varchar("user_agent", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Each email sent or tried (ADR-086), never its content. Kept 90 days. */
export const emailDeliveries = pgTable("email_deliveries", {
  id: uuid("id").primaryKey(),
  toAddress: varchar("to_address", { length: 320 }).notNull(),
  kind: varchar("kind", { length: 30 }).notNull(),
  subject: varchar("subject", { length: 200 }).notNull(),
  status: varchar("status", { length: 10 }).$type<"sent" | "failed" | "logged">().notNull(),
  providerId: varchar("provider_id", { length: 100 }),
  correlationId: varchar("correlation_id", { length: 80 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Money a business paid Bukzora, recorded by Bukzora staff (ADR-087). Never edited; voided with a reason. */
export const billingPayments = pgTable("billing_payments", {
  id: uuid("id").primaryKey(),
  number: bigint("number", { mode: "number" }).notNull().default(sql`nextval('billing_payments_number_seq')`),
  tenantId: uuid("tenant_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currency: char("currency", { length: 3 }).notNull().default("NGN"),
  method: varchar("method", { length: 10 }).$type<"transfer" | "cash" | "pos" | "other">().notNull(),
  reference: varchar("reference", { length: 120 }),
  paidOn: date("paid_on", { mode: "string" }).notNull(),
  note: varchar("note", { length: 300 }),
  proof: bytea("proof"),
  proofType: varchar("proof_type", { length: 30 }),
  recordedByStaffId: uuid("recorded_by_staff_id").notNull(),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedByStaffId: uuid("voided_by_staff_id"),
  voidReason: varchar("void_reason", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A plan in force from one day to another, inclusive (ADR-087). The plan is copied as it was. */
export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  planCode: varchar("plan_code", { length: 32 }).notNull(),
  planName: varchar("plan_name", { length: 80 }).notNull(),
  limits: jsonb("limits").notNull(),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  endsOn: date("ends_on", { mode: "string" }).notNull(),
  source: varchar("source", { length: 10 }).$type<"payment" | "free_time">().notNull(),
  paymentId: uuid("payment_id"),
  months: smallint("months"),
  priceMinor: bigint("price_minor", { mode: "bigint" }),
  reason: varchar("reason", { length: 300 }),
  createdByStaffId: uuid("created_by_staff_id").notNull(),
  endedEarlyAt: timestamp("ended_early_at", { withTimezone: true }),
  endedByStaffId: uuid("ended_by_staff_id"),
  endReason: varchar("end_reason", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** An owner's request to upgrade or renew (ADR-088). One open request per business. */
export const planRequests = pgTable("plan_requests", {
  id: uuid("id").primaryKey(),
  number: bigint("number", { mode: "number" }).notNull().default(sql`nextval('plan_requests_number_seq')`),
  tenantId: uuid("tenant_id").notNull(),
  requestedByMembershipId: uuid("requested_by_membership_id"),
  requestedByName: varchar("requested_by_name", { length: 160 }).notNull(),
  planCode: varchar("plan_code", { length: 32 }),
  months: smallint("months"),
  note: varchar("note", { length: 500 }),
  status: varchar("status", { length: 20 }).$type<"open" | "offered" | "paid_claimed" | "payment_recorded" | "done" | "closed" | "cancelled">().notNull().default("open"),
  // ADR-097: the plan's name and price when asked; what the owner accepted; who recorded and who confirmed.
  planName: varchar("plan_name", { length: 80 }),
  priceMinor: bigint("price_minor", { mode: "bigint" }),
  currency: char("currency", { length: 3 }).notNull().default("NGN"),
  termsVersion: integer("terms_version"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  termsAcceptedByMembershipId: uuid("terms_accepted_by_membership_id"),
  termsAcceptedByName: varchar("terms_accepted_by_name", { length: 160 }),
  sentBackReason: varchar("sent_back_reason", { length: 300 }),
  paymentId: uuid("payment_id"),
  recordedByStaffId: uuid("recorded_by_staff_id"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }),
  confirmedByStaffId: uuid("confirmed_by_staff_id"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  subscriptionId: uuid("subscription_id"),
  paidNote: varchar("paid_note", { length: 300 }),
  paidClaimedAt: timestamp("paid_claimed_at", { withTimezone: true }),
  closedReason: varchar("closed_reason", { length: 500 }),
  closedByStaffId: uuid("closed_by_staff_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Bukzora's answer to a request: plan, length, price, valid until (ADR-088). The newest offer counts. */
export const planOffers = pgTable("plan_offers", {
  id: uuid("id").primaryKey(),
  requestId: uuid("request_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
  planCode: varchar("plan_code", { length: 32 }).notNull(),
  planName: varchar("plan_name", { length: 80 }).notNull(),
  months: smallint("months").notNull(),
  currency: char("currency", { length: 3 }).notNull().default("NGN"),
  priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
  listPriceMinor: bigint("list_price_minor", { mode: "bigint" }),
  validUntil: date("valid_until", { mode: "string" }).notNull(),
  message: varchar("message", { length: 500 }),
  createdByStaffId: uuid("created_by_staff_id").notNull(),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  termsVersion: integer("terms_version"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Bukzora's own details for receipts and for owners to pay into (ADR-088). One row, id 1. */
export const billingSettings = pgTable("billing_settings", {
  id: smallint("id").primaryKey().default(1),
  companyName: varchar("company_name", { length: 160 }).notNull().default("Bukzora"),
  companyAddress: varchar("company_address", { length: 300 }),
  companyContact: varchar("company_contact", { length: 200 }),
  bankName: varchar("bank_name", { length: 120 }),
  accountName: varchar("account_name", { length: 160 }),
  accountNumber: varchar("account_number", { length: 20 }),
  paymentNote: varchar("payment_note", { length: 300 }),
  updatedByStaffId: uuid("updated_by_staff_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
/** A reminder sent about a plan ending (ADR-089): 7, 3, 1, 0 days before, or -1 once it has ended. */
export const planReminders = pgTable(
  "plan_reminders",
  {
    subscriptionId: uuid("subscription_id").notNull(),
    daysBefore: smallint("days_before").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.subscriptionId, table.daysBefore] })],
);

/** Each time an owner accepts a version of the Terms of use (ADR-039). */
export const termsAcceptances = pgTable("terms_acceptances", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  tenantId: uuid("tenant_id"),
  version: varchar("version", { length: 20 }).notNull(),
  method: varchar("method", { length: 16 }).$type<"sign_up" | "in_app">().notNull(),
  ip: varchar("ip", { length: 64 }),
  userAgent: varchar("user_agent", { length: 512 }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A support view of one business opened by a Bukzora staff member, for a set time (ADR-039). */
export const adminSupportViews = pgTable("admin_support_views", {
  id: uuid("id").primaryKey(),
  staffId: uuid("staff_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
  reason: varchar("reason", { length: 500 }).notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

// ADR-093: what running Bukzora costs. Bukzora staff only.
export const costUsageDaily = pgTable(
  "cost_usage_daily",
  {
    day: date("day").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    activity: varchar("activity", { length: 20 }).notNull(),
    detail: varchar("detail", { length: 40 }).notNull().default(""),
    count: bigint("count", { mode: "bigint" }).notNull().default(0n),
    tokensIn: bigint("tokens_in", { mode: "bigint" }).notNull().default(0n),
    tokensOut: bigint("tokens_out", { mode: "bigint" }).notNull().default(0n),
    serverMs: bigint("server_ms", { mode: "bigint" }).notNull().default(0n),
    bytes: bigint("bytes", { mode: "bigint" }).notNull().default(0n),
    costNanos: bigint("cost_nanos", { mode: "bigint" }).notNull().default(0n),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: "cost_usage_daily_pk", columns: [table.day, table.tenantId, table.activity, table.detail] }), index("cost_usage_daily_tenant_idx").on(table.tenantId, table.day)],
);

export const costRates = pgTable(
  "cost_rates",
  {
    key: varchar("key", { length: 30 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    usd: numeric("usd", { precision: 20, scale: 9 }).notNull(),
    setBy: uuid("set_by"),
    reason: varchar("reason", { length: 300 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: "cost_rates_pk", columns: [table.key, table.effectiveFrom] })],
);

export const costFixed = pgTable("cost_fixed", {
  id: uuid("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  provider: varchar("provider", { length: 10 }).notNull(),
  monthlyMicros: bigint("monthly_micros", { mode: "bigint" }).notNull(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on"),
  note: varchar("note", { length: 300 }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const costGoogleDaily = pgTable(
  "cost_google_daily",
  {
    day: date("day").notNull(),
    service: varchar("service", { length: 120 }).notNull(),
    costMicros: bigint("cost_micros", { mode: "bigint" }).notNull(),
    creditsMicros: bigint("credits_micros", { mode: "bigint" }).notNull().default(0n),
    currency: char("currency", { length: 3 }).notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: "cost_google_daily_pk", columns: [table.day, table.service] })],
);

/** ADR-096: questions asked of Zora and how sure the answer was, kept 180 days to improve help. */
export const zoraQuestions = pgTable("zora_questions", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  userId: uuid("user_id").notNull(),
  role: varchar("role", { length: 32 }),
  question: varchar("question", { length: 300 }).notNull(),
  articleId: varchar("article_id", { length: 80 }),
  confidence: varchar("confidence", { length: 8 }).notNull(),
  page: varchar("page", { length: 200 }),
  helpful: boolean("helpful"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-097: Bukzora's payment conditions and refund policy for plans; each change a new version. */
export const billingTerms = pgTable("billing_terms", {
  version: integer("version").primaryKey(),
  paymentConditions: text("payment_conditions").notNull(),
  refundPolicy: text("refund_policy").notNull(),
  reason: varchar("reason", { length: 300 }).notNull(),
  createdByStaffId: uuid("created_by_staff_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-097: what the owner said they paid, with the file, each time they sent it. */
export const planRequestEvidence = pgTable("plan_request_evidence", {
  id: uuid("id").primaryKey(),
  requestId: uuid("request_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currency: char("currency", { length: 3 }).notNull().default("NGN"),
  method: varchar("method", { length: 10 }).$type<"transfer" | "cash" | "pos" | "other">().notNull(),
  paidOn: date("paid_on", { mode: "string" }).notNull(),
  reference: varchar("reference", { length: 120 }),
  note: varchar("note", { length: 300 }),
  file: bytea("file").notNull(),
  fileType: varchar("file_type", { length: 30 }).notNull(),
  submittedByMembershipId: uuid("submitted_by_membership_id"),
  submittedByName: varchar("submitted_by_name", { length: 160 }).notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  status: varchar("status", { length: 12 }).$type<"waiting" | "sent_back" | "recorded" | "rejected">().notNull().default("waiting"),
  paymentId: uuid("payment_id"),
});

/** ADR-097: an upgrade request's timeline: every step, by the owner or a named staff member. */
export const planRequestEvents = pgTable("plan_request_events", {
  id: uuid("id").primaryKey(),
  requestId: uuid("request_id").notNull(),
  tenantId: uuid("tenant_id").notNull(),
  action: varchar("action", { length: 40 }).notNull(),
  actorKind: varchar("actor_kind", { length: 8 }).$type<"owner" | "staff">().notNull(),
  actorStaffId: uuid("actor_staff_id"),
  actorMembershipId: uuid("actor_membership_id"),
  actorName: varchar("actor_name", { length: 160 }).notNull(),
  reason: varchar("reason", { length: 500 }),
  data: jsonb("data"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-097: what Bukzora staff are told in the Admin portal. */
export const adminNotifications = pgTable("admin_notifications", {
  id: uuid("id").primaryKey(),
  staffId: uuid("staff_id").notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  body: varchar("body", { length: 1000 }).notNull(),
  link: varchar("link", { length: 300 }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A personal book or a group (ADR-107). Protected by row-level security as well as the space guard. */
export const spaces = pgTable("spaces", {
  id: uuid("id").primaryKey(),
  kind: varchar("kind", { length: 8 }).$type<"book" | "group">().notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  currency: char("currency", { length: 3 }).notNull(),
  timeZone: varchar("time_zone", { length: 64 }).notNull(),
  status: varchar("status", { length: 10 }).$type<"active" | "archived" | "closed">().notNull().default("active"),
  ownerUserId: uuid("owner_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A signed-in person's role in a space (ADR-107). */
export const spaceMembers = pgTable(
  "space_members",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: varchar("role", { length: 24 }).notNull(),
    status: varchar("status", { length: 10 }).$type<"active" | "removed">().notNull().default("active"),
    invitedByUserId: uuid("invited_by_user_id"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedByUserId: uuid("removed_by_user_id"),
  },
  (table) => [unique("space_members_space_id_user_id_key").on(table.spaceId, table.userId), index("space_members_user_idx").on(table.userId, table.status)],
);

/** An invite link to a space; only the hash of its token is kept (ADR-107). */
export const spaceInvites = pgTable(
  "space_invites",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    role: varchar("role", { length: 24 }).notNull(),
    email: varchar("email", { length: 320 }),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedByUserId: uuid("accepted_by_user_id"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("space_invites_space_idx").on(table.spaceId, table.createdAt)],
);

/** Plans for My Books and Cooperatives (ADR-108), apart from business plans. */
export const spacePlans = pgTable("space_plans", {
  code: varchar("code", { length: 32 }).primaryKey(),
  product: varchar("product", { length: 16 }).$type<"my_books" | "cooperatives">().notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  description: varchar("description", { length: 300 }),
  kind: varchar("kind", { length: 10 }).$type<"free" | "paid">().notNull().default("paid"),
  limits: jsonb("limits").$type<Record<string, number>>().notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  retired: boolean("retired").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A My Books or Cooperatives plan's price, in kobo, for 1 or 12 months (ADR-108). */
export const spacePlanPrices = pgTable(
  "space_plan_prices",
  {
    planCode: varchar("plan_code", { length: 32 }).notNull(),
    months: smallint("months").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("NGN"),
    priceMinor: bigint("price_minor", { mode: "bigint" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.planCode, table.months, table.currency] })],
);

/** A person's My Books plan when staff chose one (ADR-108). No row: the default plan. */
export const userPlans = pgTable("user_plans", {
  userId: uuid("user_id").primaryKey(),
  planCode: varchar("plan_code", { length: 32 }).notNull(),
  changedByStaffId: uuid("changed_by_staff_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The pilot switch for one person (ADR-108). No row: off. */
/** The pilot's week-2 and week-4 question (ADR-129): one answer per person, product and week. */
export const pilotFeedback = pgTable(
  "pilot_feedback",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    product: varchar("product", { length: 16 }).$type<"my_books" | "cooperatives">().notNull(),
    week: smallint("week").$type<2 | 4>().notNull(),
    answer: varchar("answer", { length: 10 }).$type<"very" | "somewhat" | "not_yet" | "skipped">().notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("pilot_feedback_user_product_week_key").on(table.userId, table.product, table.week)],
);

export const userFeatures = pgTable(
  "user_features",
  {
    userId: uuid("user_id").notNull(),
    feature: varchar("feature", { length: 32 }).$type<"my_books" | "cooperatives">().notNull(),
    enabled: boolean("enabled").notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    changedByStaffId: uuid("changed_by_staff_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.feature] })],
);

/** How much of a daily limit is used, per person or per space (ADR-108). */
export const usageDaily = pgTable(
  "usage_daily",
  {
    scope: varchar("scope", { length: 8 }).$type<"user" | "space">().notNull(),
    scopeId: uuid("scope_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    counter: varchar("counter", { length: 40 }).notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.scopeId, table.day, table.counter] })],
);

/** An original evidence file in the private bucket (ADR-109). The same file twice in a space is one row. */
export const evidenceFiles = pgTable(
  "evidence_files",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    sha256: char("sha256", { length: 64 }).notNull(),
    contentType: varchar("content_type", { length: 120 }).notNull(),
    bytes: integer("bytes").notNull(),
    originalName: varchar("original_name", { length: 200 }),
    objectName: varchar("object_name", { length: 200 }).notNull(),
    uploadedByUserId: uuid("uploaded_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [unique("evidence_files_space_id_sha256_key").on(table.spaceId, table.sha256)],
);

/** Which records an evidence file backs (ADR-109). */
export const evidenceLinks = pgTable(
  "evidence_links",
  {
    evidenceId: uuid("evidence_id").notNull(),
    spaceId: uuid("space_id").notNull(),
    entityType: varchar("entity_type", { length: 32 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.evidenceId, table.entityType, table.entityId] })],
);

/** What was read from an evidence file, field by field with how sure (ADR-109). */
export const evidenceExtractions = pgTable("evidence_extractions", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  /** Null for a spoken record, which has no file (ADR-116). */
  evidenceId: uuid("evidence_id"),
  target: varchar("target", { length: 32 }).$type<"transfer_receipt" | "money_record_voice" | "money_records_file">().notNull(),
  /** For a file read into several records (ADR-140): which one, in the order found. */
  part: smallint("part"),
  model: varchar("model", { length: 80 }).notNull(),
  fields: jsonb("fields").$type<Record<string, { value: string | null; confidence: string }>>().notNull(),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  acceptedFields: jsonb("accepted_fields").$type<Record<string, string | null>>(),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A confirmation link (ADR-111): only the token's hash is kept, with exactly what the recipient will see. */
export const confirmationRequests = pgTable("confirmation_requests", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  entityType: varchar("entity_type", { length: 32 }).notNull(),
  entityId: uuid("entity_id").notNull(),
  tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
  snapshot: jsonb("snapshot").$type<Record<string, string | null>>().notNull(),
  snapshotSha256: char("snapshot_sha256", { length: 64 }).notNull(),
  evidenceId: uuid("evidence_id"),
  status: varchar("status", { length: 10 }).$type<"pending" | "answered" | "revoked" | "frozen">().notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  frozenAt: timestamp("frozen_at", { withTimezone: true }),
});

/** The recipient's answer (ADR-111). One per link; never changed. */
export const confirmationAnswers = pgTable("confirmation_answers", {
  id: uuid("id").primaryKey(),
  requestId: uuid("request_id").notNull().unique(),
  spaceId: uuid("space_id").notNull(),
  answer: varchar("answer", { length: 20 }).$type<"received" | "not_received" | "different_amount" | "other">().notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }),
  note: varchar("note", { length: 500 }),
  typedName: varchar("typed_name", { length: 120 }),
  snapshotSha256: char("snapshot_sha256", { length: 64 }).notNull(),
  signedInUserId: uuid("signed_in_user_id"),
  evidenceLevel: varchar("evidence_level", { length: 12 }).$type<"link" | "signed_in">().notNull(),
  answeredAt: timestamp("answered_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The device an answer came from, recorded openly (ADR-111). Kept apart for its own retention. */
export const confirmationDevices = pgTable("confirmation_devices", {
  answerId: uuid("answer_id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  ip: varchar("ip", { length: 45 }),
  ipArea: varchar("ip_area", { length: 120 }),
  userAgent: varchar("user_agent", { length: 512 }),
  clientHints: jsonb("client_hints").$type<Record<string, string>>(),
  language: varchar("language", { length: 120 }),
  timeZone: varchar("time_zone", { length: 64 }),
  screen: varchar("screen", { length: 20 }),
  seenBeforeId: varchar("seen_before_id", { length: 64 }),
  gpsLat: numeric("gps_lat", { precision: 9, scale: 6 }),
  gpsLng: numeric("gps_lng", { precision: 9, scale: 6 }),
  gpsAccuracyM: integer("gps_accuracy_m"),
});

/** A link someone reported as suspicious (ADR-111). */
export const linkReports = pgTable("link_reports", {
  id: uuid("id").primaryKey(),
  linkKind: varchar("link_kind", { length: 20 }).$type<"confirmation">().notNull(),
  linkId: uuid("link_id").notNull(),
  reason: varchar("reason", { length: 500 }).notNull(),
  ip: varchar("ip", { length: 45 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  handledByStaffId: uuid("handled_by_staff_id"),
  handledAt: timestamp("handled_at", { withTimezone: true }),
});

/** A person's notification from their books and groups (ADR-112). */
export const accountNotifications = pgTable("account_notifications", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  spaceId: uuid("space_id"),
  kind: varchar("kind", { length: 40 }).notNull(),
  actorName: varchar("actor_name", { length: 160 }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  pushedAt: timestamp("pushed_at", { withTimezone: true }),
});

/** A phone a person turned alerts on for, for their books and groups (ADR-112). */
export const accountPushSubscriptions = pgTable("account_push_subscriptions", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  endpoint: varchar("endpoint", { length: 1000 }).notNull().unique(),
  p256dh: varchar("p256dh", { length: 100 }).notNull(),
  auth: varchar("auth", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
});

/** A personal book (ADR-113): the space's type and what its total means. */
/** A group's profile (ADR-131): one per space of kind "group". */
export const coopGroups = pgTable("coop_groups", {
  spaceId: uuid("space_id").primaryKey(),
  kind: varchar("kind", { length: 10 }).$type<"rotating" | "savings">().notNull(),
  label: varchar("label", { length: 16 }).$type<"ajo" | "esusu" | "adashe" | "alajo" | "thrift" | "cooperative" | "welfare" | "other">().notNull(),
  description: varchar("description", { length: 300 }),
  state: varchar("state", { length: 60 }),
  area: varchar("area", { length: 120 }),
  contactName: varchar("contact_name", { length: 120 }),
  contactPhone: varchar("contact_phone", { length: 32 }),
  registrationNo: varchar("registration_no", { length: 60 }),
  showMemberNames: boolean("show_member_names").notNull().default(false),
  keepPrivateDetails: boolean("keep_private_details").notNull().default(false),
  /** Rounds are counted from this day (ADR-134). */
  roundsFrom: date("rounds_from").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A group's member (ADR-132): a name in its register, with or without an account. Never deleted. */
export const coopMembers = pgTable(
  "coop_members",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    memberNo: integer("member_no").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    phone: varchar("phone", { length: 20 }),
    userId: uuid("user_id"),
    status: varchar("status", { length: 10 }).$type<"active" | "on_hold" | "left">().notNull().default("active"),
    joinedOn: date("joined_on").notNull(),
    leftOn: date("left_on"),
    contributionMinor: bigint("contribution_minor", { mode: "bigint" }),
    payoutPosition: integer("payout_position"),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("coop_members_space_id_member_no_key").on(table.spaceId, table.memberNo)],
);

/** A member's next of kin (ADR-132), where the group keeps private details. */
export const coopMemberPrivate = pgTable("coop_member_private", {
  memberId: uuid("member_id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  nextOfKin: jsonb("next_of_kin").$type<{ name: string; phone?: string | null; relationship?: string | null } | null>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A group's round (ADR-134): a due date, under the rules then in force. Immutable. */
export const coopRounds = pgTable(
  "coop_rounds",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    number: integer("number").notNull(),
    dueOn: date("due_on").notNull(),
    ruleVersionId: uuid("rule_version_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("coop_rounds_space_id_number_key").on(table.spaceId, table.number), uniqueIndex("coop_rounds_space_id_due_on_key").on(table.spaceId, table.dueOn)],
);

/** What a member owes for a round (ADR-134). Immutable: a cancelled charge is a new row with the opposite amount. */
export const coopObligations = pgTable("coop_obligations", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  roundId: uuid("round_id").notNull(),
  memberId: uuid("member_id").notNull(),
  kind: varchar("kind", { length: 16 }).$type<"contribution" | "penalty">().notNull().default("contribution"),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  cancelsObligationId: uuid("cancels_obligation_id"),
  reason: varchar("reason", { length: 200 }),
  createdByUserId: uuid("created_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Money a member paid, as reported by a collector or the treasurer, and checked by someone else (ADR-136). */
export const coopCollections = pgTable("coop_collections", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  memberId: uuid("member_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  method: varchar("method", { length: 10 }).$type<"cash" | "transfer" | "pos">().notNull(),
  receivedOn: date("received_on").notNull(),
  reference: varchar("reference", { length: 80 }),
  note: varchar("note", { length: 200 }),
  heldBy: varchar("held_by", { length: 10 }).$type<"collector" | "treasurer" | "bank">().notNull(),
  holderOfficerId: uuid("holder_officer_id"),
  requestHash: char("request_hash", { length: 64 }).notNull(),
  reportedByUserId: uuid("reported_by_user_id").notNull(),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
  status: varchar("status", { length: 10 }).$type<"reported" | "verified" | "rejected" | "reversed">().notNull().default("reported"),
  verifiedByUserId: uuid("verified_by_user_id"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  rejectedByUserId: uuid("rejected_by_user_id"),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  rejectReason: varchar("reject_reason", { length: 200 }),
  reversalRequestedByUserId: uuid("reversal_requested_by_user_id"),
  reversalRequestedAt: timestamp("reversal_requested_at", { withTimezone: true }),
  reversalReason: varchar("reversal_reason", { length: 200 }),
  reversedByUserId: uuid("reversed_by_user_id"),
  reversedAt: timestamp("reversed_at", { withTimezone: true }),
  /** What the member said it is for: their rounds, or the penalty they owe (ADR-137). */
  pays: varchar("pays", { length: 10 }).$type<"rounds" | "penalties">().notNull().default("rounds"),
});

/** How a verified collection pays a member's rounds, or money paid ahead (ADR-136). Immutable. */
export const coopAllocations = pgTable("coop_allocations", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  collectionId: uuid("collection_id").notNull(),
  obligationId: uuid("obligation_id"),
  kind: varchar("kind", { length: 10 }).$type<"round" | "penalty" | "advance">().notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  reversesAllocationId: uuid("reverses_allocation_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Money a collector or the treasurer handed over to the treasurer or the bank, confirmed by someone else (ADR-141). */
export const coopHandovers = pgTable("coop_handovers", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  fromPlace: varchar("from_place", { length: 10 }).$type<"collector" | "treasurer">().notNull(),
  fromOfficerId: uuid("from_officer_id"),
  toPlace: varchar("to_place", { length: 10 }).$type<"treasurer" | "bank">().notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  handedOn: date("handed_on").notNull(),
  reference: varchar("reference", { length: 80 }),
  note: varchar("note", { length: 200 }),
  requestHash: char("request_hash", { length: 64 }).notNull(),
  reportedByUserId: uuid("reported_by_user_id").notNull(),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
  status: varchar("status", { length: 10 }).$type<"reported" | "confirmed" | "rejected" | "reversed">().notNull().default("reported"),
  confirmedByUserId: uuid("confirmed_by_user_id"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  rejectedByUserId: uuid("rejected_by_user_id"),
  rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  rejectReason: varchar("reject_reason", { length: 200 }),
  reversalRequestedByUserId: uuid("reversal_requested_by_user_id"),
  reversalRequestedAt: timestamp("reversal_requested_at", { withTimezone: true }),
  reversalReason: varchar("reversal_reason", { length: 200 }),
  reversedByUserId: uuid("reversed_by_user_id"),
  reversedAt: timestamp("reversed_at", { withTimezone: true }),
});

/** Waiving a penalty (ADR-137): asked with a reason, then waived by a cancelling charge, or declined. */
export const coopWaivers = pgTable("coop_waivers", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  obligationId: uuid("obligation_id").notNull(),
  reason: varchar("reason", { length: 200 }).notNull(),
  requestedByUserId: uuid("requested_by_user_id").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  status: varchar("status", { length: 10 }).$type<"requested" | "waived" | "declined">().notNull().default("requested"),
  decidedByUserId: uuid("decided_by_user_id"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  cancelObligationId: uuid("cancel_obligation_id"),
});

/** A group's ledger account (ADR-135): a place money is held, what members have saved, or the group's income. */
export const coopAccounts = pgTable(
  "coop_accounts",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    code: varchar("code", { length: 64 }).notNull(),
    type: varchar("type", { length: 10 }).$type<"asset" | "liability" | "income" | "expense">().notNull(),
    officerId: uuid("officer_id"),
    memberId: uuid("member_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("coop_accounts_space_id_code_key").on(table.spaceId, table.code)],
);

/** A group journal entry (ADR-135). Immutable and balanced; a mistake is undone by a reversing entry. */
export const coopJournalEntries = pgTable("coop_journal_entries", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  postedOn: date("posted_on").notNull(),
  sourceType: varchar("source_type", { length: 16 }).$type<"collection" | "handover" | "payout" | "withdrawal" | "charge">().notNull(),
  sourceId: uuid("source_id").notNull(),
  memo: varchar("memo", { length: 200 }),
  reversesEntryId: uuid("reverses_entry_id"),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A line of a group journal entry: debit positive, credit negative. */
export const coopJournalLines = pgTable("coop_journal_lines", {
  id: uuid("id").primaryKey(),
  entryId: uuid("entry_id").notNull(),
  spaceId: uuid("space_id").notNull(),
  accountId: uuid("account_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
});

/** A group's rules from a date (ADR-131). Immutable: a change is a new version. */
export const coopRuleVersions = pgTable(
  "coop_rule_versions",
  {
    id: uuid("id").primaryKey(),
    spaceId: uuid("space_id").notNull(),
    version: integer("version").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("coop_rule_versions_space_id_version_key").on(table.spaceId, table.version)],
);

export const books = pgTable("books", {
  spaceId: uuid("space_id").primaryKey(),
  bookType: varchar("book_type", { length: 24 }).notNull(),
  totalMeaning: varchar("total_meaning", { length: 10 }).$type<"recorded" | "holding" | "owed">().notNull(),
  description: varchar("description", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A book's categories (ADR-113). Hidden, never deleted, once used. */
export const bookCategories = pgTable("book_categories", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  name: varchar("name", { length: 60 }).notNull(),
  direction: varchar("direction", { length: 4 }).$type<"in" | "out" | "both">().notNull(),
  archived: boolean("archived").notNull().default(false),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The people money goes to or comes from in a book (ADR-113). Names, not accounts. */
export const bookPeople = pgTable("book_people", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  phone: varchar("phone", { length: 32 }),
  note: varchar("note", { length: 200 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A My Books record (ADR-114). Never changed: corrections, removals and moves add a cancelling record. */
export const bookEntries = pgTable("book_entries", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  kind: varchar("kind", { length: 10 }).$type<"in" | "out" | "lend" | "borrow" | "repay_in" | "repay_out">().notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currency: char("currency", { length: 3 }).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  personId: uuid("person_id"),
  categoryId: uuid("category_id"),
  note: varchar("note", { length: 300 }),
  reference: varchar("reference", { length: 80 }),
  dueOn: date("due_on", { mode: "string" }),
  settlesEntryId: uuid("settles_entry_id"),
  reversesEntryId: uuid("reverses_entry_id"),
  replacesEntryId: uuid("replaces_entry_id"),
  reason: varchar("reason", { length: 200 }),
  movedToSpaceId: uuid("moved_to_space_id"),
  movedToEntryId: uuid("moved_to_entry_id"),
  movedFromSpaceId: uuid("moved_from_space_id"),
  movedFromEntryId: uuid("moved_from_entry_id"),
  source: varchar("source", { length: 12 }).$type<"typed" | "receipt" | "voice" | "file" | "group_copy" | "moved">().notNull().default("typed"),
  /** ADR-143: the person's line in a collection this Money in pays. */
  collectionDueId: uuid("collection_due_id"),
  requestSha256: char("request_sha256", { length: 64 }).notNull(),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-143: a list of a book's people, kept and used again for collections. */
export const bookLists = pgTable("book_lists", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  archived: boolean("archived").notNull().default(false),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bookListPeople = pgTable(
  "book_list_people",
  {
    listId: uuid("list_id").notNull(),
    personId: uuid("person_id").notNull(),
    spaceId: uuid("space_id").notNull(),
    position: integer("position").notNull().default(0),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.listId, table.personId] })],
);

/** ADR-143: rent, dues or a levy collected from a list, fixed or any amount, once, monthly or yearly. */
export const bookCollections = pgTable("book_collections", {
  id: uuid("id").primaryKey(),
  spaceId: uuid("space_id").notNull(),
  listId: uuid("list_id").notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }),
  repeat: varchar("repeat", { length: 8 }).$type<"once" | "monthly" | "yearly">().notNull(),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  categoryId: uuid("category_id"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  requestHash: char("request_hash", { length: 64 }).notNull(),
  createdByUserId: uuid("created_by_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bookCollectionPeriods = pgTable("book_collection_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  spaceId: uuid("space_id").notNull(),
  collectionId: uuid("collection_id").notNull(),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  endsOn: date("ends_on", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const bookCollectionDues = pgTable("book_collection_dues", {
  id: uuid("id").primaryKey().defaultRandom(),
  spaceId: uuid("space_id").notNull(),
  periodId: uuid("period_id").notNull(),
  personId: uuid("person_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-122: a small photo of a staff member. */
export const userPhotos = pgTable("user_photos", {
  userId: uuid("user_id").primaryKey(),
  mimeType: varchar("mime_type", { length: 16 }).notNull(),
  bytes: bytea("bytes").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-122: a manager's new login or password reset, waiting for the owner or an administrator. */
export const staffLoginRequests = pgTable("staff_login_requests", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  membershipId: uuid("membership_id").notNull(),
  kind: varchar("kind", { length: 8 }).$type<"create" | "reset">().notNull(),
  passwordHash: varchar("password_hash", { length: 255 }),
  status: varchar("status", { length: 10 }).$type<"PENDING" | "APPROVED" | "REFUSED" | "CANCELLED">().notNull().default("PENDING"),
  requestedBy: uuid("requested_by").notNull(),
  decidedBy: uuid("decided_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-125: the Bukzora PIN that opens the screen lock, as an argon2id hash. */
export const userUnlockPins = pgTable("user_unlock_pins", {
  userId: uuid("user_id").primaryKey(),
  pinHash: varchar("pin_hash", { length: 255 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ADR-125: fingerprint or face, as a passkey on the person's device. Only its public key is kept. */
export const userPasskeys = pgTable("user_passkeys", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  credentialId: varchar("credential_id", { length: 1024 }).notNull(),
  publicKey: bytea("public_key").notNull(),
  counter: bigint("counter", { mode: "number" }).notNull().default(0),
  transports: varchar("transports", { length: 120 }),
  label: varchar("label", { length: 120 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  removedAt: timestamp("removed_at", { withTimezone: true }),
});

/** ADR-125: whether a sign-in (a session family) is locked, its wrong tries, and the passkey challenge it waits on. */
export const signInLocks = pgTable("sign_in_locks", {
  familyId: uuid("family_id").primaryKey(),
  userId: uuid("user_id").notNull(),
  signedInAt: timestamp("signed_in_at", { withTimezone: true }),
  lockedAt: timestamp("locked_at", { withTimezone: true }),
  failures: smallint("failures").notNull().default(0),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  challenge: varchar("challenge", { length: 128 }),
  challengeExpiresAt: timestamp("challenge_expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
