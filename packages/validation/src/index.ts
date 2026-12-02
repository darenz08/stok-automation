import { z } from "zod";

// ============================================================================
// Auth & Admin Schemas
// ============================================================================

const adminUsernameSchema = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, "Username harus 3–32 karakter (huruf, angka, titik, garis bawah, atau tanda hubung).");

const adminEmailSchema = z.string().trim().email("Email tidak valid").max(160);
const adminLoginCredentials = z.object({
  password: z.string().min(8, "Password minimal 8 karakter").max(128),
  totpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Kode 2FA harus 6 digit")
    .optional()
    .or(z.literal("")),
});

export const adminLoginSchema = z.union([
  adminLoginCredentials.extend({ identifier: z.union([adminEmailSchema, adminUsernameSchema]) }),
  adminLoginCredentials.extend({ email: adminEmailSchema })
    .transform(({ email, ...credentials }) => ({ ...credentials, identifier: email })),
]);

export const createAdminSchema = z.object({
  email: z.string().trim().email().max(160),
  username: adminUsernameSchema.or(z.literal("")).optional(),
  name: z.string().trim().min(2).max(120),
  password: z
    .string()
    .min(12, "Password minimal 12 karakter")
    .max(128)
    .regex(/[A-Z]/, "Harus mengandung huruf besar")
    .regex(/[a-z]/, "Harus mengandung huruf kecil")
    .regex(/[0-9]/, "Harus mengandung angka"),
  roleCode: z.enum(["SUPER_ADMIN", "OPERATIONS_ADMIN", "SUPPORT_ADMIN", "AUDITOR"]),
});

export const toggle2faSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "Kode TOTP harus 6 digit"),
});


// ============================================================================
// Product Schemas
// ============================================================================

export const productSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Z0-9_-]+$/, "Kode produk hanya huruf kapital, angka, underscore, dan dash"),
  name: z.string().trim().min(3).max(160),
  description: z.string().trim().max(1000).optional().default(""),
  activationMode: z.enum(["SELF_SERVICE", "ADMIN_ASSISTED"]).default("ADMIN_ASSISTED"),
  activationInstructions: z.string().trim().min(10).max(4000),
  warrantyDays: z.coerce.number().int().min(0).max(365).default(30),
  maxSlotsPerToken: z.coerce.number().int().min(1).max(20).default(1),
  lowStockThreshold: z.coerce.number().int().min(1).max(500).default(5),
  isActive: z.boolean().default(true),
});

export const simpleProductSchema = z.object({
  name: productSchema.shape.name,
  durationDays: z.number().int().positive(),
});

// ============================================================================
// Inventory Schemas
// ============================================================================

export const manualInventorySlotSchema = z.object({
  productId: z.string().uuid(),
  sourceReference: z.string().trim().min(2).max(160),
  entitlementCode: z.string().trim().min(3).max(255),
  fulfillmentPayload: z.string().trim().min(3).max(2000),
  slotCount: z.coerce.number().int().min(1).max(500).default(1),
  allowDuplicateReference: z.boolean().default(false),
  expiresAt: z.string().datetime().optional().nullable(),
  internalNotes: z.string().trim().max(1000).optional().default(""),
});

export const bulkImportPreviewSchema = z.object({
  productId: z.string().uuid(),
  format: z.enum(["MULTILINE", "PIPE_STRUCTURED", "CSV", "TXT"]),
  rawContent: z.string().min(1, "Konten import tidak boleh kosong").max(500000),
  defaultSourceReference: z.string().trim().max(160).optional().default("BULK_IMPORT"),
  defaultExpiresAt: z.string().datetime().optional().nullable(),
  internalNotes: z.string().trim().max(1000).optional().default(""),
  allowDuplicateLines: z.boolean().default(false),
});

export const bulkInventoryActionSchema = z.object({
  slotIds: z.array(z.string().uuid()).min(1).max(200),
  action: z.enum(["DISABLE", "ENABLE", "MARK_EXPIRED"]),
  reason: z.string().trim().min(3).max(300),
});

// ============================================================================
// Claim Token Schemas
// ============================================================================

export const generateTokenSchema = z.object({
  productId: z.string().uuid(),
  slotCount: z.coerce.number().int().min(1).max(20).default(1),
  ttlHours: z.coerce.number().int().min(1).max(720).default(24),
  customerReference: z.string().trim().max(160).optional().default(""),
  verifiedPaymentRef: z.string().trim().max(160)
    .refine((value) => value.length === 0 || value.length >= 2, "Referensi pembayaran minimal 2 karakter jika diisi.")
    .default(""),
  notes: z.string().trim().max(500).optional().default(""),
});

export const generateBulkTokenSchema = generateTokenSchema.extend({
  quantity: z.coerce.number().int().min(1).max(50),
});

export const revokeTokenSchema = z.object({
  reason: z.string().trim().min(3, "Alasan pembatalan wajib diisi").max(300),
});

export const replaceLostTokenSchema = z.object({
  reason: z.string().trim().min(3, "Alasan penggantian token wajib diisi").max(300),
  ttlHours: z.coerce.number().int().min(1).max(720).optional(),
});

// ============================================================================
// Customer Claim Schemas
// ============================================================================

export const customerClaimRedeemSchema = z.object({
  token: z.string().trim().min(16).max(128),
  idempotencyKey: z.string().trim().min(8).max(128),
  customerEmail: z.string().trim().email("Email tujuan aktivasi tidak valid").max(160).optional().or(z.literal("")),
  customerNote: z.string().trim().max(300).optional().default(""),
});

export const completeActivationSchema = z.object({
  status: z.enum(["COMPLETED", "FAILED"]),
  activationProof: z.string().trim().min(3, "Bukti/referensi aktivasi wajib diisi").max(1000),
  externalReference: z.string().trim().max(255).optional().default(""),
});

// ============================================================================
// Warranty & Replacement Schemas
// ============================================================================

export const createWarrantyReplacementSchema = z.object({
  originalClaimId: z.string().uuid(),
  reason: z.string().trim().min(5, "Alasan garansi/penggantian wajib diisi").max(500),
  issueCategory: z.enum([
    "INVITE_EXPIRED",
    "ACTIVATION_FAILED",
    "ENTITLEMENT_REVOKED",
    "WRONG_SLOT_ASSIGNED",
    "OTHER",
  ]),
  externalProviderRevoked: z.boolean().default(false),
  externalProviderNote: z.string().trim().max(500).optional().default(""),
  replacementTtlHours: z.coerce.number().int().min(1).max(168).default(24),
});

// ============================================================================
// System Settings Schema
// ============================================================================

export const systemSettingsUpdateSchema = z.object({
  settings: z
    .array(
      z.object({
        key: z.string().trim().min(2).max(100),
        value: z.string().max(2000),
        description: z.string().max(300).optional(),
      })
    )
    .min(1)
    .max(50),
});

// ============================================================================
// Pagination & Filtering
// ============================================================================

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(""),
  status: z.string().trim().max(40).optional().default(""),
  sortBy: z.string().trim().max(40).optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});
