import { z } from "zod";

const booleanFromEnv = z.preprocess((value) => {
  if (value === undefined || value === "") return undefined;
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return value;
}, z.boolean().optional());

// Cloud SQL connector sockets look like /cloudsql/PROJECT:REGION:INSTANCE.
// postgres.js appends /.s.PGSQL.5432 when this value is the host option.
const socketDirSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z
    .string()
    .regex(/^\/(?:[^/\s?]+\/)*[^/\s?]+$/, "must be an absolute path")
    .optional(),
);

export function socketDirFromEnv(value: string | undefined): string | undefined {
  const parsed = socketDirSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error("Invalid environment configuration: DATABASE_SOCKET_DIR: must be an absolute path");
  }
  return parsed.data;
}

const optionalText = z.preprocess((value) => (value === "" ? undefined : value), z.string().min(1).optional());
const optionalUrl = z.preprocess((value) => (value === "" ? undefined : value), z.string().url().optional());

const fromAddress = z.string().refine((value) => {
  const match = /^(?:.*<([^<>]+)>\s*|\s*([^<>\s]+)\s*)$/.exec(value);
  const address = (match?.[1] ?? match?.[2] ?? "").trim();
  return z.string().email().safeParse(address).success;
}, "must be an email address");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_PORT: z.coerce.number().int().positive().default(3001),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    DATABASE_URL: z.string().min(1),
    DATABASE_SOCKET_DIR: socketDirSchema.optional(),
    REDIS_URL: z.string().optional(),
    JWT_SECRET: z.string().min(32),
    JWT_ACCESS_TTL: z.string().default("15m"),
    JWT_REFRESH_TTL: z.string().default("7d"),
    WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
    PUBLIC_WEB_ORIGIN: optionalUrl,
    COOKIE_SECURE: booleanFromEnv,
    COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
    THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
    THROTTLE_AUTH_LIMIT: z.coerce.number().int().positive().default(20),
    INVITE_TOKEN_EXPOSE: booleanFromEnv,
    TRUST_PROXY: booleanFromEnv,
    // How many proxies sit in front of the API (ADR-043): Google's front end, plus the web app when it forwards /api.
    // Rate limits key on the client address found this many hops back; check it on staging (pilot runbook).
    TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
    // ADR-082: shared with the web and admin apps, which add it to the requests they pass on, so the API knows to
    // read the visitor's address one step further back. Set by Terraform; unset on a developer's machine.
    WEB_PROXY_SECRET: z.string().min(32).optional(),
    // ADR-089: sent by Cloud Scheduler in x-bizora-cron to run the daily plan reminders. Set by Terraform; when unset
    // the job route answers "not found".
    CRON_SECRET: z.string().min(32).optional(),
    // Plan given to new organizations (Addendum v1.2 §12). Must match a row in the plans table.
    DEFAULT_PLAN_CODE: z.enum(["free", "starter", "business"]).optional(),
    // Lifetime of a staff PIN session's refresh token on a shop device.
    STAFF_SESSION_TTL: z.string().default("12h"),
    // Phone alerts (ADR-083): the VAPID private key, 32 random bytes in base64, made by Terraform. Unset: no alerts.
    VAPID_PRIVATE_KEY: optionalText.refine((value) => value === undefined || /^[A-Za-z0-9+/_-]{43}=?$/.test(value), "must be 32 bytes in base64"),
    EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
    EMAIL_API_KEY: optionalText,
    EMAIL_FROM: optionalText,
    GOOGLE_OAUTH_CLIENT_ID: optionalText,
    GOOGLE_OAUTH_CLIENT_SECRET: optionalText,
    GOOGLE_OAUTH_ISSUER: optionalUrl,
    // Admin portal (ADR-037): its address (for Google's return address), and the first super admins.
    ADMIN_WEB_ORIGIN: optionalUrl,
    ADMIN_BOOTSTRAP_EMAILS: optionalText,
    // AI capture (ADR-018). off: no AI; vertex: Gemini on Vertex AI in VERTEX_PROJECT; fake: canned drafts for tests.
    AI_PROVIDER: z.enum(["off", "vertex", "fake"]).default("off"),
    VERTEX_PROJECT: optionalText,
    VERTEX_LOCATION: z.string().min(1).default("global"),
    // ADR-094: Flash-Lite for every AI need, about a sixth of Flash's price. VERTEX_THINKING sets how much the model
    // thinks before answering (more costs more); unset leaves the model's own default.
    VERTEX_MODEL: z.string().min(1).default("gemini-3.1-flash-lite"),
    VERTEX_THINKING: z.enum(["minimal", "low", "medium", "high"]).optional(),
    // ADR-093: Google's billing export table in BigQuery ("project.dataset.gcp_billing_export_v1_…"), its location,
    // and the project whose costs are counted. Set by Terraform once billing export is on; unset: no Google bill.
    BILLING_EXPORT_TABLE: optionalText.refine((value) => value === undefined || /^[a-z][a-z0-9-]{4,62}\.[A-Za-z0-9_]{1,1024}\.[A-Za-z0-9_]{1,1024}$/.test(value), "must be project.dataset.table"),
    BILLING_EXPORT_LOCATION: z.string().min(2).default("EU"),
    COST_PROJECT_ID: optionalText,
    // ADR-109: the private bucket for original receipts and other evidence in books and groups. Unset outside
    // production: files are kept in memory for tests and local work. Unset in production: uploads are refused.
    EVIDENCE_BUCKET: optionalText,
    // No longer limits anything: reads are paid for in AI credits a month (ADR-120). Still accepted so the deploy
    // settings that set it keep working; to be removed with the production environment.
    AI_DAILY_CAPTURE_LIMIT: z.coerce.number().int().min(0).default(100),
  })
  .superRefine((value, ctx) => {
    if (value.EMAIL_PROVIDER === "resend") {
      if (!value.EMAIL_API_KEY) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["EMAIL_API_KEY"], message: "is required when EMAIL_PROVIDER is resend" });
      }
      if (!value.EMAIL_FROM || !fromAddress.safeParse(value.EMAIL_FROM).success) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["EMAIL_FROM"], message: "must be an email address when EMAIL_PROVIDER is resend" });
      }
    } else if (value.EMAIL_FROM && !fromAddress.safeParse(value.EMAIL_FROM).success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["EMAIL_FROM"], message: "must be an email address" });
    }
    if (value.AI_PROVIDER === "vertex" && !value.VERTEX_PROJECT) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["VERTEX_PROJECT"], message: "is required when AI_PROVIDER is vertex" });
    }
    // Real businesses (ADR-042): invitations and resets must arrive by email, and their tokens never leave the server.
    if (value.NODE_ENV === "production" && value.EMAIL_PROVIDER === "console") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["EMAIL_PROVIDER"], message: "must be a real email provider in production" });
    }
    if (value.NODE_ENV === "production" && value.INVITE_TOKEN_EXPOSE === true) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["INVITE_TOKEN_EXPOSE"], message: "must be off in production; invitations are sent by email" });
    }
    if (value.AI_PROVIDER === "fake" && value.NODE_ENV === "production") {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["AI_PROVIDER"], message: "fake is for tests only" });
    }
    if (Boolean(value.GOOGLE_OAUTH_CLIENT_ID) !== Boolean(value.GOOGLE_OAUTH_CLIENT_SECRET)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["GOOGLE_OAUTH_CLIENT_ID"], message: "client id and secret must both be set" });
    }
  });

export type AppEnv = Omit<
  z.infer<typeof envSchema>,
  | "COOKIE_SECURE"
  | "INVITE_TOKEN_EXPOSE"
  | "TRUST_PROXY"
  | "TRUST_PROXY_HOPS"
  | "WEB_PROXY_SECRET"
  | "CRON_SECRET"
  | "DATABASE_SOCKET_DIR"
  | "EMAIL_PROVIDER"
  | "VAPID_PRIVATE_KEY"
  | "EMAIL_API_KEY"
  | "EMAIL_FROM"
  | "PUBLIC_WEB_ORIGIN"
  | "GOOGLE_OAUTH_CLIENT_ID"
  | "GOOGLE_OAUTH_CLIENT_SECRET"
  | "GOOGLE_OAUTH_ISSUER"
  | "ADMIN_WEB_ORIGIN"
  | "ADMIN_BOOTSTRAP_EMAILS"
  | "DEFAULT_PLAN_CODE"
  | "STAFF_SESSION_TTL"
  | "AI_PROVIDER"
  | "VERTEX_PROJECT"
  | "VERTEX_LOCATION"
  | "VERTEX_MODEL"
  | "VERTEX_THINKING"
  | "AI_DAILY_CAPTURE_LIMIT"
  | "EVIDENCE_BUCKET"
> & {
  EVIDENCE_BUCKET?: string;
  AI_PROVIDER?: "off" | "vertex" | "fake";
  VERTEX_PROJECT?: string;
  VERTEX_LOCATION?: string;
  VERTEX_MODEL?: string;
  VERTEX_THINKING?: "minimal" | "low" | "medium" | "high";
  AI_DAILY_CAPTURE_LIMIT?: number;
  COOKIE_SECURE: boolean;
  INVITE_TOKEN_EXPOSE: boolean;
  TRUST_PROXY: boolean;
  TRUST_PROXY_HOPS?: number;
  WEB_PROXY_SECRET?: string;
  CRON_SECRET?: string;
  DATABASE_SOCKET_DIR?: string;
  EMAIL_PROVIDER?: "console" | "resend";
  VAPID_PRIVATE_KEY?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  PUBLIC_WEB_ORIGIN?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_OAUTH_ISSUER?: string;
  ADMIN_WEB_ORIGIN?: string;
  ADMIN_BOOTSTRAP_EMAILS?: string;
  DEFAULT_PLAN_CODE?: "free" | "starter" | "business";
  STAFF_SESSION_TTL?: string;
};

export function publicWebOrigin(env: { PUBLIC_WEB_ORIGIN?: string; WEB_ORIGIN: string }): string {
  return (env.PUBLIC_WEB_ORIGIN ?? env.WEB_ORIGIN).replace(/\/$/, "");
}

export function ttlToMs(ttl: string): number {
  const match = /^(\d+)(ms|s|m|h|d)$/.exec(ttl);
  if (!match) {
    throw new Error(`Invalid TTL: ${ttl}`);
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
  return amount * multipliers[unit as keyof typeof multipliers];
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const { DATABASE_SOCKET_DIR: socketDir, ...rest } = parsed.data;
  return {
    ...rest,
    ...(socketDir ? { DATABASE_SOCKET_DIR: socketDir } : {}),
    COOKIE_SECURE: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === "production",
    INVITE_TOKEN_EXPOSE: parsed.data.INVITE_TOKEN_EXPOSE ?? false,
    TRUST_PROXY: parsed.data.TRUST_PROXY ?? parsed.data.NODE_ENV === "production",
  };
}
