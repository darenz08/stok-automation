import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().default("HOME DIGITAL — ChatGPT Claim Center"),
  APP_URL: z.string().url().default("http://localhost:3100"),
  APP_TIMEZONE: z.string().default("Asia/Jakarta"),
  PORT: z.coerce.number().int().positive().default(3100),

  DATABASE_URL: z
    .string()
    .min(1)
    .default(
      "postgresql://hd_claim_user:hd_claim_dev_password_2026@localhost:5439/home_digital_claim?schema=public"
    ),

  ENCRYPTION_KEY_HEX: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY_HEX must be 64 hex characters (32 bytes)")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters")
    .default("dev_only_session_secret_change_me_in_production_32chars"),
  RECEIPT_SECRET: z
    .string()
    .min(32, "RECEIPT_SECRET must be at least 32 characters")
    .default("dev_only_receipt_secret_change_me_in_production_32chars"),

  ADMIN_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  ADMIN_LOCKOUT_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  ADMIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  COOKIE_SECURE: z
    .string()
    .transform((v) => v === "true")
    .or(z.boolean())
    .default(false),

  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  TELEGRAM_BOT_ENABLED: z
    .string()
    .transform((v) => v === "true")
    .or(z.boolean())
    .default(false),
  TELEGRAM_ADMIN_WHITELIST: z.string().optional().default(""),
  TELEGRAM_ALERT_CHAT_ID: z.string().optional().default(""),
  TELEGRAM_OUTBOX_POLL_MS: z.coerce.number().int().min(1000).max(60000).default(5000),

  DEFAULT_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  LOW_STOCK_THRESHOLD: z.coerce.number().int().min(1).max(1000).default(5),
  EXPIRING_SOON_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  MAX_WARRANTY_REPLACEMENTS_PER_CLAIM: z.coerce.number().int().min(1).max(5).default(1),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv && process.env.NODE_ENV !== "test") {
    return cachedEnv;
  }
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    if (
      parsed.data.SESSION_SECRET.startsWith("dev_only_") ||
      parsed.data.RECEIPT_SECRET.startsWith("dev_only_") ||
      parsed.data.ENCRYPTION_KEY_HEX ===
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    ) {
      throw new Error(
        "Production environment cannot use default development secrets. Configure strong ENCRYPTION_KEY_HEX, SESSION_SECRET, and RECEIPT_SECRET."
      );
    }
  }
  cachedEnv = parsed.data;
  return parsed.data;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function getTelegramWhitelistIds(): bigint[] {
  const raw = getEnv().TELEGRAM_ADMIN_WHITELIST;
  if (!raw.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map((s) => BigInt(s));
}

export const JAKARTA_TIMEZONE = "Asia/Jakarta";

export function formatJakartaDateTime(date: Date | string | null | undefined): string {
  if (!date) return "-";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: JAKARTA_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d) + " WIB";
}

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|cookie|authorization|otp|passphrase|encryption|payload|fulfillment|privatekey|apikey)/i;

export function redactSensitive<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("hd_clm_") || value.length > 64) {
      return (value.startsWith("hd_clm_") ? "[REDACTED_CLAIM_TOKEN]" : value) as unknown as T;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item)) as unknown as T;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitive(v);
      }
    }
    return out as T;
  }
  return value;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>) {
    const entry = {
      level: "info",
      timestamp: new Date().toISOString(),
      message,
      ...(meta ? { meta: redactSensitive(meta) } : {}),
    };
    console.log(JSON.stringify(entry));
  },
  warn(message: string, meta?: Record<string, unknown>) {
    const entry = {
      level: "warn",
      timestamp: new Date().toISOString(),
      message,
      ...(meta ? { meta: redactSensitive(meta) } : {}),
    };
    console.warn(JSON.stringify(entry));
  },
  error(message: string, meta?: Record<string, unknown>) {
    const entry = {
      level: "error",
      timestamp: new Date().toISOString(),
      message,
      ...(meta ? { meta: redactSensitive(meta) } : {}),
    };
    console.error(JSON.stringify(entry));
  },
};

export const ROLE_PERMISSIONS = {
  SUPER_ADMIN: [
    "dashboard:read",
    "products:read",
    "products:write",
    "inventory:read",
    "inventory:write",
    "tokens:read",
    "tokens:write",
    "tokens:revoke",
    "claims:read",
    "claims:activate",
    "reservations:read",
    "reservations:release",
    "warranty:read",
    "warranty:write",
    "admins:read",
    "admins:write",
    "notifications:read",
    "notifications:write",
    "audit:read",
    "health:read",
    "settings:read",
    "settings:write",
  ],
  OPERATIONS_ADMIN: [
    "dashboard:read",
    "products:read",
    "inventory:read",
    "inventory:write",
    "tokens:read",
    "tokens:write",
    "tokens:revoke",
    "claims:read",
    "claims:activate",
    "reservations:read",
    "reservations:release",
    "warranty:read",
    "warranty:write",
    "notifications:read",
    "audit:read",
    "health:read",
  ],
  SUPPORT_ADMIN: [
    "dashboard:read",
    "products:read",
    "inventory:read",
    "tokens:read",
    "tokens:write",
    "claims:read",
    "claims:activate",
    "reservations:read",
    "warranty:read",
    "notifications:read",
    "health:read",
  ],
  AUDITOR: [
    "dashboard:read",
    "products:read",
    "inventory:read",
    "tokens:read",
    "claims:read",
    "reservations:read",
    "warranty:read",
    "notifications:read",
    "audit:read",
    "health:read",
  ],
} as const;

export type RoleCode = keyof typeof ROLE_PERMISSIONS;
export type Permission = (typeof ROLE_PERMISSIONS)[RoleCode][number];

export function hasPermission(rolePermissions: readonly string[], required: Permission): boolean {
  return rolePermissions.includes(required);
}
