import { Inject, Injectable } from "@nestjs/common";
import { BRAND_MIN_CONTRAST, contrastWithWhite, formatAddressDisplay, handleSchema, logoUploadSchema, updateBrandingSchema, updatePublicProfileSchema, type BrandingView, type LogoType } from "@bizora/contracts";
import { formatMoney } from "@bizora/money/format";
import { publicWebOrigin, type AppEnv } from "@bizora/config/env";
import { and, asc, eq, isNull } from "drizzle-orm";
import QRCode from "qrcode";
import { ApiError } from "../../common/errors.js";
import { canManageOrganizationSettings } from "../../common/tenant-scope.js";
import type { TenantContext } from "../../common/tenant-context.js";
import type { AppDatabase, DbExecutor } from "../../db/database.js";
import { addresses, branches, businesses, onlineSettings, organizationLogos, organizations } from "../../db/schema.js";
import { APP_ENV, DB } from "../../tokens.js";
import { AuditService } from "../audit/audit.service.js";
import { brandFor, renderPdf, type BrandedDocument, type CompanyBranding, type DocumentBrand, type DocumentModel } from "../sales/sale-document.js";
import { inspectLogo, type LogoProblem } from "./logo-image.js";

const PROBLEM: Record<LogoProblem, string> = {
  not_image: "Choose a PNG or JPG picture.",
  too_big: "This picture is too big. Use one under 512 KB.",
  too_small: "This picture is too small. Use one at least 16 pixels wide and high.",
  too_large_pixels: "This picture is too large. Use one at most 2,000 pixels wide and high.",
  unreadable: "This picture cannot be printed on documents. Save it again as PNG or JPG and try again.",
};

/** Company branding: logo, colour and the texts printed on documents for customers (ADR-021). */
@Injectable()
export class BrandingService {
  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  async view(tenant: TenantContext): Promise<BrandingView> {
    const [row] = await this.db
      .select({
        handle: organizations.handle,
        about: organizations.about,
        primaryColor: organizations.primaryColor,
        receiptMessage: organizations.receiptMessage,
        invoiceMessage: organizations.invoiceMessage,
        documentTerms: organizations.documentTerms,
        logoType: organizationLogos.contentType,
        logoSha: organizationLogos.sha256,
        logoWidth: organizationLogos.width,
        logoHeight: organizationLogos.height,
        logoSize: organizationLogos.byteSize,
      })
      .from(organizations)
      .leftJoin(organizationLogos, eq(organizationLogos.tenantId, organizations.id))
      .where(eq(organizations.id, tenant.tenantId))
      .limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "Organization not found.", 404);
    return {
      handle: row.handle,
      about: row.about,
      primaryColor: row.primaryColor,
      receiptMessage: row.receiptMessage,
      invoiceMessage: row.invoiceMessage,
      documentTerms: row.documentTerms,
      logo:
        row.logoSha && row.logoType
          ? { version: row.logoSha.slice(0, 12), contentType: row.logoType as LogoType, width: row.logoWidth ?? 0, height: row.logoHeight ?? 0, byteSize: row.logoSize ?? 0 }
          : null,
    };
  }

  async update(tenant: TenantContext, raw: unknown) {
    this.requireOrganizationWide(tenant);
    const payload = updateBrandingSchema.parse(raw);
    const text = (value: string | null | undefined) => (value === undefined ? undefined : value || null);
    const changes = {
      ...(payload.primaryColor ? { primaryColor: payload.primaryColor.toUpperCase() } : {}),
      ...(payload.accentColor ? { accentColor: payload.accentColor.toUpperCase() } : {}),
      ...(payload.receiptMessage !== undefined ? { receiptMessage: text(payload.receiptMessage) } : {}),
      ...(payload.invoiceMessage !== undefined ? { invoiceMessage: text(payload.invoiceMessage) } : {}),
      ...(payload.documentTerms !== undefined ? { documentTerms: text(payload.documentTerms) } : {}),
    };
    await this.db
      .update(organizations)
      .set({ ...changes, updatedBy: tenant.userId })
      .where(eq(organizations.id, tenant.tenantId));
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "branding.updated",
      entityType: "organization",
      entityId: tenant.tenantId,
      correlationId: tenant.correlationId,
      metadata: { changed: Object.keys(changes) },
    });
    return this.view(tenant);
  }

  async uploadLogo(tenant: TenantContext, raw: unknown) {
    this.requireOrganizationWide(tenant);
    const payload = logoUploadSchema.parse(raw);
    const data = Buffer.from(payload.dataBase64, "base64");
    const checked = inspectLogo(data);
    if (typeof checked === "string") throw new ApiError("BAD_LOGO", PROBLEM[checked], 400, [{ field: "logo", message: PROBLEM[checked] }]);
    if (checked.contentType !== payload.contentType) throw new ApiError("BAD_LOGO", PROBLEM.not_image, 400, [{ field: "logo", message: PROBLEM.not_image }]);
    const values = { contentType: checked.contentType, data: checked.data, byteSize: checked.data.length, width: checked.width, height: checked.height, sha256: checked.sha256, updatedBy: tenant.userId, updatedAt: new Date() };
    await this.db
      .insert(organizationLogos)
      .values({ tenantId: tenant.tenantId, ...values })
      .onConflictDoUpdate({ target: organizationLogos.tenantId, set: values });
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "branding.logo_updated",
      entityType: "organization",
      entityId: tenant.tenantId,
      correlationId: tenant.correlationId,
      metadata: { contentType: checked.contentType, width: checked.width, height: checked.height, byteSize: checked.data.length },
    });
    return this.view(tenant);
  }

  async removeLogo(tenant: TenantContext) {
    this.requireOrganizationWide(tenant);
    const removed = await this.db.delete(organizationLogos).where(eq(organizationLogos.tenantId, tenant.tenantId)).returning({ tenantId: organizationLogos.tenantId });
    if (removed.length > 0) {
      await this.audit.record({ tenantId: tenant.tenantId, actorUserId: tenant.userId, action: "branding.logo_removed", entityType: "organization", entityId: tenant.tenantId, correlationId: tenant.correlationId });
    }
    return this.view(tenant);
  }

  async logo(tenant: TenantContext) {
    const [row] = await this.db.select().from(organizationLogos).where(eq(organizationLogos.tenantId, tenant.tenantId)).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "There is no logo yet.", 404);
    return { contentType: row.contentType, data: row.data, etag: `"${row.sha256.slice(0, 16)}"` };
  }

  /**
   * What customer pages show: the owner's message for this page, whether there is a logo, the business's link name
   * (so the page can sit at /<handle>/…) and its colour when readable. No picture bytes.
   */
  async publicBrand(tenantId: string, kind: "receipt" | "invoice"): Promise<{ message: string | null; hasLogo: boolean; handle: string | null; color: string | null }> {
    const [row] = await this.db
      .select({
        receiptMessage: organizations.receiptMessage,
        invoiceMessage: organizations.invoiceMessage,
        handle: organizations.handle,
        color: organizations.primaryColor,
        logo: organizationLogos.tenantId,
      })
      .from(organizations)
      .leftJoin(organizationLogos, eq(organizationLogos.tenantId, organizations.id))
      .where(eq(organizations.id, tenantId))
      .limit(1);
    return {
      message: (kind === "receipt" ? row?.receiptMessage : row?.invoiceMessage) ?? null,
      hasLogo: Boolean(row?.logo),
      handle: row?.handle ?? null,
      color: readable(row?.color ?? null),
    };
  }

  /** The business's own link name and one line about it (6e). Changing the name keeps old links working. */
  async updateProfile(tenant: TenantContext, raw: unknown) {
    this.requireOrganizationWide(tenant);
    const payload = updatePublicProfileSchema.parse(raw);
    const [current] = await this.db.select({ handle: organizations.handle }).from(organizations).where(eq(organizations.id, tenant.tenantId)).limit(1);
    if (payload.handle && payload.handle !== current?.handle) {
      const [taken] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.handle, payload.handle)).limit(1);
      if (taken) throw new ApiError("HANDLE_TAKEN", "Another business already uses that name. Try another.", 409, [{ field: "handle", message: "Another business already uses that name." }]);
    }
    const changes = {
      ...(payload.handle ? { handle: payload.handle } : {}),
      ...(payload.about !== undefined ? { about: payload.about || null } : {}),
    };
    try {
      await this.db.update(organizations).set({ ...changes, updatedBy: tenant.userId }).where(eq(organizations.id, tenant.tenantId));
    } catch (error) {
      // Two owners racing for the same name: the unique index decides.
      if (String((error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code) === "23505") {
        throw new ApiError("HANDLE_TAKEN", "Another business already uses that name. Try another.", 409, [{ field: "handle", message: "Another business already uses that name." }]);
      }
      throw error;
    }
    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "profile.updated",
      entityType: "organization",
      entityId: tenant.tenantId,
      correlationId: tenant.correlationId,
      metadata: { changed: Object.keys(changes), ...(payload.handle && payload.handle !== current?.handle ? { from: current?.handle, to: payload.handle } : {}) },
    });
    return this.view(tenant);
  }

  /** Whether a link name can be used: free, well formed and not kept for Bukzora. */
  async handleAvailable(tenant: TenantContext, raw: string) {
    const parsed = handleSchema.safeParse(raw);
    if (!parsed.success) return { handle: raw, available: false, reason: parsed.error.issues[0]?.message ?? "Not a valid name." };
    const [taken] = await this.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.handle, parsed.data)).limit(1);
    if (taken && taken.id !== tenant.tenantId) return { handle: parsed.data, available: false, reason: "Another business already uses that name." };
    return { handle: parsed.data, available: true, reason: null };
  }

  /** A business's public page: who they are and how to reach them. Nothing about sales, customers or money. */
  async publicProfile(handle: string) {
    const parsed = handleSchema.safeParse(handle);
    if (!parsed.success) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    const [org] = await this.db
      .select({ id: organizations.id, name: organizations.name, handle: organizations.handle, about: organizations.about, phone: organizations.phoneE164, color: organizations.primaryColor, addressId: organizations.addressId, logo: organizationLogos.tenantId })
      .from(organizations)
      .leftJoin(organizationLogos, eq(organizationLogos.tenantId, organizations.id))
      // A business Bukzora has suspended has no public page while suspended (ADR-071 addendum). Its customers'
      // receipts and statements still open: they are the customer's records.
      .where(and(eq(organizations.handle, parsed.data), eq(organizations.bizoraHold, "none")))
      .limit(1);
    if (!org) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    // The company's own phone and address, or else its first shop's.
    const [business] = await this.db
      .select({ phone: businesses.phoneE164, addressId: businesses.addressId })
      .from(businesses)
      .where(eq(businesses.tenantId, org.id))
      .orderBy(asc(businesses.createdAt))
      .limit(1);
    const addressId = org.addressId ?? business?.addressId ?? null;
    const [address] = addressId ? await this.db.select().from(addresses).where(and(eq(addresses.tenantId, org.id), eq(addresses.id, addressId))).limit(1) : [];
    return {
      name: org.name,
      handle: org.handle,
      about: org.about,
      phone: org.phone ?? business?.phone ?? null,
      address: address
        ? formatAddressDisplay({ shopNumber: address.shopNumber, lineOrBlock: address.lineOrBlock, marketOrPlaza: address.marketOrPlaza, line1: address.line1, city: address.city, subdivisionName: null })
        : null,
      color: readable(org.color),
      hasLogo: Boolean(org.logo),
    };
  }

  async publicLogo(handle: string) {
    const parsed = handleSchema.safeParse(handle);
    if (!parsed.success) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    const [org] = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(and(eq(organizations.handle, parsed.data), eq(organizations.bizoraHold, "none")))
      .limit(1);
    if (!org) throw new ApiError("NOT_FOUND", "Business not found.", 404);
    return this.logoForTenant(org.id);
  }

  /** The logo for a customer page, found from that page's own token by the caller. */
  async logoForTenant(tenantId: string) {
    const [row] = await this.db.select().from(organizationLogos).where(eq(organizationLogos.tenantId, tenantId)).limit(1);
    if (!row) throw new ApiError("NOT_FOUND", "There is no logo.", 404);
    return { contentType: row.contentType, data: row.data, etag: `"${row.sha256.slice(0, 16)}"` };
  }

  /** Branding for one kind of document, read in the same transaction or connection as the document. */
  async documentBrand(executor: DbExecutor, tenantId: string, kind: BrandedDocument): Promise<DocumentBrand> {
    const brand = brandFor(await this.companyBranding(executor, tenantId), kind);
    const shop = await this.storefrontLink(executor, tenantId);
    return shop ? { ...brand, shop } : brand;
  }

  /**
   * ADR-081: while the business's storefront is online, receipts and invoices carry its link and a QR code, so every
   * sale points the customer back to the shop. Nothing when it is offline, taken down or the business suspended.
   */
  private async storefrontLink(executor: DbExecutor, tenantId: string) {
    const [row] = await executor
      .select({ handle: organizations.handle })
      .from(organizations)
      .innerJoin(onlineSettings, eq(onlineSettings.tenantId, organizations.id))
      .where(and(eq(organizations.id, tenantId), eq(organizations.bizoraHold, "none"), eq(onlineSettings.published, true), isNull(onlineSettings.takenDownAt)))
      .limit(1);
    if (!row?.handle) return null;
    const link = `${publicWebOrigin(this.env)}/${row.handle}`;
    try {
      return { link, qr: await QRCode.toBuffer(link, { type: "png", errorCorrectionLevel: "M", margin: 1, width: 240 }) };
    } catch {
      return { link, qr: null };
    }
  }

  private async companyBranding(executor: DbExecutor, tenantId: string): Promise<CompanyBranding | null> {
    const [row] = await executor
      .select({
        primaryColor: organizations.primaryColor,
        receiptMessage: organizations.receiptMessage,
        invoiceMessage: organizations.invoiceMessage,
        documentTerms: organizations.documentTerms,
        logo: organizationLogos.data,
      })
      .from(organizations)
      .leftJoin(organizationLogos, eq(organizationLogos.tenantId, organizations.id))
      .where(eq(organizations.id, tenantId))
      .limit(1);
    return row ?? null;
  }

  /** A made-up receipt or invoice with the company's branding, to check how documents look before sending real ones. */
  async sample(tenant: TenantContext, kind: "receipt" | "invoice") {
    const [organization] = await this.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, tenant.tenantId)).limit(1);
    const [business] = tenant.businessId
      ? await this.db
          .select({ name: businesses.name, phone: businesses.phoneE164, currency: businesses.baseCurrencyCode, timezone: businesses.timezone })
          .from(businesses)
          .where(and(eq(businesses.tenantId, tenant.tenantId), eq(businesses.id, tenant.businessId)))
          .limit(1)
      : [];
    const [branch] = tenant.branchId
      ? await this.db
          .select({ name: branches.name })
          .from(branches)
          .where(and(eq(branches.tenantId, tenant.tenantId), eq(branches.id, tenant.branchId)))
          .limit(1)
      : [];
    const currency = business?.currency.trim() ?? "NGN";
    const money = (minor: bigint) => formatMoney(minor, currency, "en-NG");
    const name = business?.name ?? organization?.name ?? "Your shop";
    const when = new Intl.DateTimeFormat("en-NG", { timeZone: business?.timezone ?? "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const title = kind === "receipt" ? "Receipt" : "Invoice";
    const model: DocumentModel = {
      type: kind,
      title,
      number: "SAMPLE",
      fileName: `${title}-SAMPLE.pdf`,
      shop: [name, branch && branch.name !== name ? branch.name : null, business?.phone ?? null].filter((value): value is string => Boolean(value)),
      details: [
        [`${title} no.`, "SAMPLE"],
        ["Date", when],
        ["Customer", "Sample customer"],
      ],
      lines: [
        { description: "Sample item", quantity: "2 pieces", price: money(150_000n), total: money(300_000n) },
        { description: "Another item", quantity: "1 piece", price: money(250_000n), total: money(250_000n) },
      ],
      totals: [["Total", money(550_000n), true]],
      notices: [{ text: "SAMPLE: this shows how your documents look. It is not a real sale.", tone: "info" }],
    };
    return { fileName: model.fileName, pdf: await renderPdf(model, await this.documentBrand(this.db, tenant.tenantId, kind)) };
  }

  private requireOrganizationWide(tenant: TenantContext) {
    if (!canManageOrganizationSettings(tenant)) throw new ApiError("FORBIDDEN", "Company branding needs organization-wide access.", 403);
  }
}

/** Brand colours too light for white backgrounds are not used on customer pages. */
function readable(hex: string | null) {
  return hex && /^#[0-9A-Fa-f]{6}$/.test(hex) && contrastWithWhite(hex) >= BRAND_MIN_CONTRAST ? hex : null;
}
