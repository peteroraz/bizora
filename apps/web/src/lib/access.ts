import { Permission } from "@bizora/contracts";

/** What the signed-in person may see. Comes from GET /api/v1/auth/me (tenant.permissions and tenant.deviceId). */
export type Access = {
  permissions: readonly string[];
  /** The person's job function (OWNER, MANAGER, …). Only the owner closes a shop (ADR-032). */
  role?: string;
  /** ADR-080: gets storefront enquiries (owners and managers always; others when the owner chose them). */
  receivesEnquiries?: boolean;
  /** True when a shop staff member signed in with a PIN on an enrolled shop device. */
  staffSession: boolean;
  /** Who owns work saved offline on this device (see lib/offline/outbox.ts). */
  owner?: { tenantId: string; membershipId: string } | null;
  /** The shop currently selected (a PIN device is always in its own shop). */
  branchId?: string | null;
  /** The one shop this person is kept to, if any: they send from and receive into it only (ADR-047). */
  membershipBranchId?: string | null;
  /** How the business sells (ADR-016): simple, or sales desk → cashier → store keeper. */
  salesFlow?: "simple" | "desk";
  /** What staff can sell (ADR-041): products from the list, any typed item, or both. */
  salesItems?: "products" | "typed" | "both";
  /** A sale can be recorded as just an amount (ADR-069). */
  amountSales?: boolean;
  /** Where the business is: decides how phone numbers and amounts are typed (ADR-027). */
  country?: string;
  currency?: string;
  /** The business's time zone, for showing when things happened. */
  timezone?: string;
  /** Saying a sale on the phone (ADR-040); Bukzora operations can switch it off for a business (ADR-045). */
  offlineVoice?: boolean;
  /** For Zora (ADR-096): the person's name, the business's name and kind, and the parts of the menu it uses. */
  personName?: string;
  businessName?: string;
  businessType?: string;
  modules?: readonly string[];
};

export const noAccess: Access = { permissions: [], staffSession: false };

export function can(access: Access, ...anyOf: string[]) {
  return anyOf.some((permission) => access.permissions.includes(permission));
}

/**
 * Which permissions open each main menu item. Any one of them is enough; null means everyone.
 * Unknown items are hidden (deny by default). The server still checks every request.
 */
const moduleRules: Record<string, readonly string[] | null> = {
  home: null,
  settings: null,
  sales: [Permission.SALES_CREATE, Permission.SALES_READ_OWN, Permission.SALES_READ_ALL, Permission.SALES_COLLECT, Permission.SALES_RELEASE],
  jobs: [Permission.SALES_CREATE, Permission.SALES_READ_OWN, Permission.SALES_READ_ALL],
  stock: [Permission.STOCK_READ],
  customers: [Permission.CUSTOMERS_READ, Permission.CUSTOMERS_LOOKUP],
  debtors: [Permission.DEBTORS_READ],
  suppliers: [Permission.PURCHASES_MANAGE, Permission.MONEY_READ],
  money: [Permission.MONEY_READ, Permission.BANK_RECONCILE, Permission.CASH_CLOSE, Permission.EXPENSES_RECORD],
  staff: [Permission.STAFF_MANAGE, Permission.DEVICES_MANAGE, Permission.USERS_READ, Permission.USERS_INVITE],
  online: [Permission.ONLINE_MANAGE],
  // ADR-080: not a job permission but the person's own setting, checked in navAllowed.
  enquiries: null,
  reports: [Permission.REPORTS_SALES_READ, Permission.REPORTS_STOCK_READ, Permission.REPORTS_PROFIT_READ],
};

/** The permissions that open a menu item, or null when everyone may open it. Throws for unknown items. */
export function moduleRule(id: string): readonly string[] | null {
  const rule = moduleRules[id];
  if (rule === undefined) throw new Error(`No access rule for menu item ${id}`);
  return rule;
}

/** Main menu items this person can open. */
export function navAllowed(access: Access, id: string) {
  const rule = moduleRules[id];
  if (rule === undefined) return false;
  if (id === "enquiries") return access.receivesEnquiries === true && !access.staffSession;
  // A store keeper only needs Sales in the desk flow, to see what goods to give out.
  if (id === "sales" && access.salesFlow !== "desk") {
    return can(access, Permission.SALES_CREATE, Permission.SALES_READ_OWN, Permission.SALES_READ_ALL, Permission.SALES_COLLECT);
  }
  return rule === null || can(access, ...rule);
}

/** How this person may use Customers: the full list, a counter lookup (cashier), or not at all. */
export function customerMode(access: Access): "list" | "lookup" | "none" {
  if (can(access, Permission.CUSTOMERS_READ)) return "list";
  if (can(access, Permission.CUSTOMERS_LOOKUP)) return "lookup";
  return "none";
}

export type HomeCard =
  | "sales"
  | "mySales"
  | "money"
  | "cash"
  | "debtors"
  | "stock"
  | "staff"
  | "approval"
  | "toCollect"
  | "toRelease"
  | "followups"
  | "findCustomer";

/** Home dashboard cards for this person's job. Each card needs the permission that shows its figures. */
export function homeCards(access: Access): HomeCard[] {
  const cards: HomeCard[] = [];
  // Desk flow: the cashier's and store keeper's waiting lists come first.
  if (access.salesFlow === "desk" && can(access, Permission.SALES_COLLECT)) cards.push("toCollect");
  if (access.salesFlow === "desk" && can(access, Permission.SALES_RELEASE)) cards.push("toRelease");
  if (can(access, Permission.SALES_READ_ALL)) cards.push("sales");
  else if (can(access, Permission.SALES_READ_OWN)) cards.push("mySales");
  if (can(access, Permission.MONEY_READ)) cards.push("money");
  // The expected cash in the drawer stays hidden from whoever counts it (blind count).
  if (can(access, Permission.CASH_EXPECTED_READ)) cards.push("cash");
  if (can(access, Permission.DEBTORS_READ)) cards.push("debtors");
  if (can(access, Permission.STOCK_READ)) cards.push("stock");
  if (can(access, Permission.STAFF_MANAGE)) cards.push("staff");
  if (can(access, Permission.SALES_VOID, Permission.STOCK_ADJUST, Permission.EXPENSES_APPROVE)) cards.push("approval");
  if (can(access, Permission.CUSTOMERS_READ)) cards.push("followups");
  else if (can(access, Permission.CUSTOMERS_LOOKUP)) cards.push("findCustomer");
  return cards;
}

export const settingsTabs = [
  "organization",
  "plan",
  "brand",
  "business",
  "shop",
  "branches",
  "hours",
  "appearance",
  "security",
  "support",
] as const;
export type SettingsTab = (typeof settingsTabs)[number];

/** Settings tabs this person can use. "appearance" (theme and language) is personal, so everyone gets it. */
export function visibleSettingsTabs(
  access: Access,
  _staffFeatures: boolean,
): SettingsTab[] {
  return settingsTabs.filter((tab) => {
    switch (tab) {
      case "organization":
      case "plan":
        // The plan, its end date and what Bukzora recorded as paid (ADR-087).
        return can(access, Permission.ORG_SETTINGS_MANAGE);
      case "brand":
        return can(access, Permission.BRANDING_MANAGE);
      case "business":
      case "shop":
        return can(access, Permission.BUSINESS_SETTINGS_MANAGE);
      case "branches":
        return can(
          access,
          Permission.BRANCH_SETTINGS_MANAGE,
          Permission.BRANCHES_MANAGE,
        );
      case "hours":
        // Opening hours, shop locks and permission to work late are the owner's alone (ADR-034).
        return access.role === "OWNER" && !access.staffSession;
      case "appearance":
        return true;
      case "security":
        // PIN staff have no email, password or Google sign-in to manage.
        return !access.staffSession;
      case "support":
        // What Bukzora staff looked at or did (ADR-039): for whoever reads the business's activity.
        return can(access, Permission.AUDIT_READ) && !access.staffSession;
    }
  });
}
