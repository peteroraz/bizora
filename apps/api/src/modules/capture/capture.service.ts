import { Inject, Injectable, Logger } from "@nestjs/common";
import { CAPTURE_AUDIO_TYPES, CAPTURE_FIELDS, CAPTURE_MAX_ROWS, CAPTURE_TARGETS, CAPTURE_VOICE_MAX_BYTES, Permission, captureRequestSchema, type CaptureResult, type CaptureTarget } from "@bizora/contracts";
import type { AppEnv } from "@bizora/config/env";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { ApiError } from "../../common/errors.js";
import type { TenantContext } from "../../common/tenant-context.js";
import { localDate } from "../../common/zoned-day.js";
import type { AppDatabase } from "../../db/database.js";
import { aiUsage, branches, products } from "../../db/schema.js";
import type { Logger as AppLogger } from "pino";
import { APP_ENV, DB, LOGGER } from "../../tokens.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { FeatureService } from "../entitlements/feature.service.js";
import { AuditService } from "../audit/audit.service.js";
import { requireBusiness } from "../inventory/inventory-scope.js";
import { CAPTURE_MODEL, type CaptureModel, type CaptureUsage } from "./capture-model.js";
import { meter } from "../../common/meter.js";
import { AiCreditsService } from "../credits/ai-credits.service.js";
import { RowStream } from "./row-stream.js";

/**
 * How a read is answered (ADR-119). `onStart` is called once every check has passed and the model is about to be
 * asked, so a streamed answer can begin; `onRows` gets rows as they are read. `receivedAt` is when the request
 * arrived, before its body was read, so the time spent uploading can be measured.
 */
export type CaptureOptions = { onStart?: () => void; onRows?: (rows: Record<string, string>[]) => void; receivedAt?: bigint };

const msSince = (start: bigint) => Math.round(Number(process.hrtime.bigint() - start) / 1_000_000);

/** Who may capture what: the same people who may import it. */
const TARGET_PERMISSION: Record<CaptureTarget, string> = {
  products: Permission.PRODUCTS_MANAGE,
  sales: Permission.SALES_CREATE,
  stock_in: Permission.STOCK_RECEIVE,
  statement: Permission.BANK_RECONCILE,
  cart: Permission.SALES_CREATE,
  stock_count: Permission.STOCK_COUNT,
  stock_change: Permission.STOCK_COUNT,
  stock_move: Permission.STOCK_TRANSFER,
  job: Permission.SALES_CREATE,
};

const TIMEOUT_MS = 90_000;
const MAX_CELL = 200;
const MAX_PRODUCT_NAMES = 400;

/**
 * AI capture (ADR-018). Photos, scans and voice notes go to the model and come back as draft rows for the review
 * table. Capture never saves business data: a person checks the rows and saves them through the import endpoints.
 * The model's answer is treated as untrusted text: only known fields survive, as short strings.
 */
@Injectable()
export class CaptureService {
  private readonly logger = new Logger(CaptureService.name);

  constructor(
    @Inject(DB) private readonly db: AppDatabase,
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CAPTURE_MODEL) private readonly model: CaptureModel | null,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(FeatureService) private readonly features: FeatureService,
    @Inject(LOGGER) private readonly appLogger: AppLogger,
    @Inject(AiCreditsService) private readonly credits: AiCreditsService,
  ) {}

  /** Reads are counted against the shop being worked in; in "All shops", the business's first open shop. */
  private async shopFor(tenant: TenantContext, businessId: string) {
    if (tenant.membershipBranchId ?? tenant.branchId) return (tenant.membershipBranchId ?? tenant.branchId) as string;
    const [first] = await this.db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.tenantId, tenant.tenantId), eq(branches.businessId, businessId), isNull(branches.closedAt)))
      .orderBy(asc(branches.createdAt))
      .limit(1);
    if (!first) throw new ApiError("BRANCH_REQUIRED", "Choose a shop first.", 400);
    return first.id;
  }

  async status(tenant: TenantContext) {
    await requireBusiness(this.db, tenant);
    const owner = await this.credits.forBusiness(tenant.tenantId);
    const switchedOn = (await this.features.isOn(tenant.tenantId, "photo_reads")) && (await this.entitlements.hasFeature(tenant.tenantId, "ai"));
    return {
      enabled: this.model !== null && owner.allowance > 0 && switchedOn,
      credits: await this.credits.status(owner),
      targets: (Object.keys(TARGET_PERMISSION) as CaptureTarget[]).filter((target) => tenant.permissions.includes(TARGET_PERMISSION[target] as never)),
    };
  }

  /**
   * A recording sent as it is (ADR-119), not as text inside JSON: a third smaller. It is then read exactly like a voice
   * note sent the other way.
   */
  async voice(tenant: TenantContext, body: unknown, query: { target?: unknown; note?: unknown; type?: unknown }, options: CaptureOptions = {}): Promise<CaptureResult> {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new ApiError("VALIDATION_FAILED", "Record the voice note again: nothing arrived.", 400);
    if (body.length > CAPTURE_VOICE_MAX_BYTES) throw new ApiError("VALIDATION_FAILED", "This voice note is too long. Record a shorter one.", 413);
    const type = typeof query.type === "string" ? query.type.split(";")[0]!.trim().toLowerCase() : "";
    if (!(CAPTURE_AUDIO_TYPES as readonly string[]).includes(type)) throw new ApiError("VALIDATION_FAILED", "This recording cannot be read. Record it again in Bukzora.", 415);
    const target = typeof query.target === "string" && (CAPTURE_TARGETS as readonly string[]).includes(query.target) ? query.target : null;
    if (!target) throw new ApiError("VALIDATION_FAILED", "Choose what the voice note is for.", 400);
    const note = typeof query.note === "string" && query.note.trim() ? query.note : undefined;
    return this.capture(tenant, { target, files: [{ mimeType: type, data: body.toString("base64") }], ...(note ? { note } : {}) }, options);
  }

  async capture(tenant: TenantContext, raw: unknown, options: CaptureOptions = {}): Promise<CaptureResult> {
    const started = process.hrtime.bigint();
    const payload = captureRequestSchema.parse(raw);
    if (!tenant.permissions.includes(TARGET_PERMISSION[payload.target] as never)) {
      throw new ApiError("FORBIDDEN", "You cannot add these records.", 403);
    }
    if (!this.model) throw new ApiError("AI_OFF", "Reading photos and voice notes is not switched on for this organization.", 503);
    await this.features.assertOn(tenant.tenantId, "photo_reads");
    await this.entitlements.assertFeature(tenant.tenantId, "ai", "Reading photos and voice notes is part of paid plans. Ask Bukzora to upgrade your plan, or type the rows instead.");
    const business = await requireBusiness(this.db, tenant);
    const today = localDate(new Date(), business.timezone);
    const shopId = await this.shopFor(tenant, business.id);
    const bytes = payload.files.reduce((sum, file) => sum + Math.floor((file.data.length * 3) / 4), 0);

    // ADR-120: credits are held before the model is asked, and the read is paid for by what it used when it ends.
    // Refused here, nothing is counted and the model is not asked.
    const ticket = await this.credits.start(await this.credits.forBusiness(tenant.tenantId));
    // Reads a shop a day are still counted, for Bukzora's own view of use (Admin); they no longer limit anything.
    await this.db
      .insert(aiUsage)
      .values({ tenantId: tenant.tenantId, branchId: shopId, day: today, captures: 1, inputBytes: BigInt(bytes) })
      .onConflictDoUpdate({
        target: [aiUsage.tenantId, aiUsage.branchId, aiUsage.day],
        set: { captures: sql`${aiUsage.captures} + 1`, inputBytes: sql`${aiUsage.inputBytes} + ${bytes}`, updatedAt: new Date() },
      });

    let productNames: string[];
    try {
      productNames = await this.productNames(tenant.tenantId, business.id);
    } catch (error) {
      await this.credits.finish(ticket, null);
      throw error;
    }
    const fields = CAPTURE_FIELDS[payload.target];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    options.onStart?.();
    const asked = process.hrtime.bigint();
    let firstRowMs: number | null = null;
    let streamed = 0;
    const stream = options.onRows ? new RowStream() : null;
    const onText = stream
      ? (text: string) => {
          // Each row is checked exactly as the whole answer will be, so what is shown early is what is kept.
          const rows = sanitize({ rows: stream.feed(text) }, fields).rows.slice(0, CAPTURE_MAX_ROWS - streamed);
          if (rows.length === 0) return;
          if (firstRowMs === null) firstRowMs = msSince(asked);
          streamed += rows.length;
          options.onRows?.(rows);
        }
      : undefined;
    let answer: unknown;
    // ADR-093: every read is counted for the business, with the tokens Google bills for it, also when it fails.
    let used: CaptureUsage = { tokensIn: 0, tokensOut: 0 };
    try {
      answer = await this.model.extract(
        { target: payload.target, fields, files: payload.files, note: payload.note, today, productNames, currency: business.baseCurrencyCode.trim() },
        controller.signal,
        (usage) => {
          used = usage;
        },
        onText,
      );
      // ADR-119: the model's time is kept with the read, so the Costs page can show seconds a read.
      meter({ activity: "ai_read", detail: payload.target, tokensIn: used.tokensIn, tokensOut: used.tokensOut, serverMs: msSince(asked), tenantId: tenant.tenantId });
    } catch (error) {
      // A read that failed costs the business nothing (ADR-120), though Google may bill Bukzora for it.
      await this.credits.finish(ticket, null).catch(() => undefined);
      meter({ activity: "ai_read", detail: `${payload.target}_failed`.slice(0, 40), tokensIn: used.tokensIn, tokensOut: used.tokensOut, serverMs: msSince(asked), tenantId: tenant.tenantId });
      // Content is never logged, only that the call failed.
      this.logger.warn(`Capture failed for tenant ${tenant.tenantId}: ${error instanceof Error ? error.name : "error"}`);
      throw new ApiError("AI_FAILED", "The photo or voice note could not be read just now. Try again, or type the rows.", 502);
    } finally {
      clearTimeout(timer);
    }
    const modelMs = msSince(asked);
    const result = sanitize(answer, fields);
    const audio = payload.files.some((file) => file.mimeType.startsWith("audio/"));
    // Where the seconds go (ADR-119). Only sizes and times; never what was said or shown.
    const timing = { uploadMs: options.receivedAt === undefined ? null : Math.round(Number(started - options.receivedAt) / 1_000_000), firstRowMs, modelMs, serverMs: msSince(started) };
    this.appLogger.info({ tenantId: tenant.tenantId, target: payload.target, audio, bytes, rows: result.rows.length, streamed: stream !== null, ...timing }, "capture read");

    await this.audit.record({
      tenantId: tenant.tenantId,
      actorUserId: tenant.userId,
      action: "capture.drafted",
      entityType: "capture",
      entityId: null,
      correlationId: tenant.correlationId,
      businessId: business.id,
      actorType: "AI_AGENT",
      metadata: {
        target: payload.target,
        branchId: shopId,
        model: this.model.name,
        files: payload.files.map((file) => file.mimeType),
        rows: result.rows.length,
        warnings: result.warnings.length,
        bytes,
        timing,
      },
    });
    const credits = await this.credits.finish(ticket, used);
    return { target: payload.target, ...result, credits };
  }

  /** The shop's product names, so the model can match what it reads to them. */
  private async productNames(tenantId: string, businessId: string) {
    const rows = await this.db
      .select({ name: products.name })
      .from(products)
      .where(and(eq(products.tenantId, tenantId), eq(products.businessId, businessId), isNull(products.archivedAt)))
      .orderBy(asc(products.name))
      .limit(MAX_PRODUCT_NAMES);
    return rows.map((row) => row.name);
  }
}

/**
 * Keeps only what the review table can show: known fields as short single-line strings, at most CAPTURE_MAX_ROWS
 * rows, with empty rows dropped. Anything else in the model's answer is ignored.
 */
export function sanitize(answer: unknown, fields: readonly string[]): Pick<CaptureResult, "rows" | "warnings" | "transcript"> {
  const object = answer && typeof answer === "object" ? (answer as Record<string, unknown>) : {};
  const cell = (value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value !== "string") return "";
    // Control characters (new lines, tabs and the like) become spaces, so every value is one line.
    const oneLine = Array.from(value, (char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char)).join("");
    return oneLine.replace(/\s+/g, " ").trim().slice(0, MAX_CELL);
  };
  const rows = (Array.isArray(object.rows) ? object.rows : [])
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row))
    .map((row) => Object.fromEntries(fields.map((field) => [field, cell(row[field])])))
    .filter((row) => Object.values(row).some((value) => value !== ""))
    .slice(0, CAPTURE_MAX_ROWS);
  const warnings = (Array.isArray(object.warnings) ? object.warnings : [])
    .map((warning) => cell(warning))
    .filter(Boolean)
    .slice(0, 10);
  const transcript = typeof object.transcript === "string" && object.transcript.trim() ? object.transcript.trim().slice(0, 4000) : null;
  if (Array.isArray(object.rows) && object.rows.length > CAPTURE_MAX_ROWS) warnings.push(`Only the first ${CAPTURE_MAX_ROWS} rows were kept. Capture the rest separately.`);
  return { rows, warnings, transcript };
}
