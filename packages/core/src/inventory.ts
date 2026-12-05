import crypto from "node:crypto";
import { prisma, InventorySlotStatus, AuditActorType, Prisma } from "@home-digital/database";
import {
  encryptSensitive,
  sha256Hex,
  assertAuthorizedFulfillmentPayload,
} from "@home-digital/security";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";

export interface StructuredFulfillmentData {
  version: "structured_v1";
  email: string;
  accessCode: string;
  supportLink: string;
  notes: string;
}

export interface ParsedImportRow {
  lineNumber: number;
  entitlementCode: string;
  fulfillmentPayload: string;
  structured?: StructuredFulfillmentData;
  sourceReference: string;
  expiresAt: string | null;
  internalNotes: string;
  fingerprint: string;
  valid: boolean;
  errors: string[];
  isDuplicateInBatch: boolean;
  isDuplicateInDb: boolean;
}

function cleanColumn(val: string | undefined): string {
  return (val ?? "").trim().replace(/\s+/g, " ");
}

export function tryParseStructuredPayload(plaintext: string): StructuredFulfillmentData | null {
  if (!plaintext.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(plaintext) as Partial<StructuredFulfillmentData>;
    if (parsed.version === "structured_v1" && typeof parsed.email === "string") {
      return {
        version: "structured_v1",
        email: parsed.email,
        accessCode: parsed.accessCode ?? "",
        supportLink: parsed.supportLink ?? "",
        notes: parsed.notes ?? "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

function generateSlotCode(productCode: string): string {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  const cleanPrefix = productCode.replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return `SLT-${cleanPrefix}-${rand}`;
}

export function computeEntitlementFingerprint(productId: string, entitlementCode: string): string {
  return sha256Hex(`${productId}::${entitlementCode.trim().toLowerCase()}`);
}

/**
 * Parses MULTILINE, TXT, or CSV inventory import input, validates each line,
 * enforces compliance rules (no shared passwords/cookies/OTPs), and checks
 * both in-batch and database duplicates BEFORE saving.
 */
export async function previewInventoryImport(input: {
  productId: string;
  format: "MULTILINE" | "PIPE_STRUCTURED" | "CSV" | "TXT";
  rawContent: string;
  defaultSourceReference?: string;
  defaultExpiresAt?: string | null;
  internalNotes?: string;
  allowDuplicateLines?: boolean;
}): Promise<{
  rows: ParsedImportRow[];
  summary: {
    totalLines: number;
    validCount: number;
    invalidCount: number;
    duplicateInBatchCount: number;
    duplicateInDbCount: number;
    allowDuplicateLines: boolean;
  };
}> {
  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) {
    throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  }
  if (!product.isActive) {
    throw new AppError("PRODUCT_INACTIVE", "Aktifkan produk kembali sebelum menambah stok.", 409);
  }

  const allowDuplicates = Boolean(input.allowDuplicateLines);
  const rawLines = input.rawContent.split(/\r?\n/);

  const seenFingerprints = new Set<string>();
  const rows: ParsedImportRow[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = (rawLines[i] ?? "").trim();
    const lineNumber = i + 1;
    if (rawLine.length === 0 || rawLine.startsWith("#")) continue;

    // Skip header rows if present
    if (
      rows.length === 0 &&
      ((input.format === "CSV" && /^entitlement_?code/i.test(rawLine)) ||
        ((input.format === "PIPE_STRUCTURED" || input.format === "MULTILINE") &&
          /^email\s*\|/i.test(rawLine)))
    ) {
      continue;
    }

    const errors: string[] = [];
    let entitlementCode = "";
    let fulfillmentPayload = "";
    let structured: StructuredFulfillmentData | undefined;
    let sourceReference = input.defaultSourceReference || "BULK_IMPORT";
    let expiresAt: string | null = input.defaultExpiresAt ?? null;
    let internalNotes = input.internalNotes ?? "";

    if (input.format === "CSV") {
      // Columns: entitlementCode,fulfillmentPayload,sourceReference,expiresAt,internalNotes
      const cols = parseCsvLine(rawLine);
      entitlementCode = cleanColumn(cols[0]);
      fulfillmentPayload = cleanColumn(cols[1]) || entitlementCode;
      if (cleanColumn(cols[2])) sourceReference = cleanColumn(cols[2]);
      if (cleanColumn(cols[3])) expiresAt = cleanColumn(cols[3]);
      if (cleanColumn(cols[4])) internalNotes = cleanColumn(cols[4]);
    } else if (input.format === "PIPE_STRUCTURED") {
      // Strict 3-4 column pipe format:
      // Email | Sandi Aktivasi | Link buat kode | Keterangan (opsional)
      const parts = rawLine.split("|").map((p) => cleanColumn(p));
      if (parts.length < 3 || parts.length > 4) {
        errors.push(
          `Baris ${lineNumber}: Format kolom salah (${parts.length} kolom). Gunakan: Email | Sandi Aktivasi | Link buat kode | Keterangan (opsional).`
        );
      }
      const email = parts[0] ?? "";
      const accessCode = parts[1] ?? "";
      const supportLink = parts[2] ?? "";
      const notes = parts[3] ?? "";

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push(`Baris ${lineNumber}: Kolom 1 harus berupa alamat email referensi yang valid.`);
      }
      if (accessCode.length < 3) {
        errors.push(`Baris ${lineNumber}: Kolom 2 (sandi aktivasi) minimal 3 karakter.`);
      }
      if (supportLink.length < 3) {
        errors.push(`Baris ${lineNumber}: Kolom 3 (link buat kode) minimal 3 karakter.`);
      }
      // Reject raw 6-digit OTP or Base32 TOTP secret in column 3
      if (/^\d{6}$/.test(supportLink) || /^[A-Z2-7]{16,32}$/.test(supportLink)) {
        errors.push(
          `Baris ${lineNumber}: Kolom 3 terdeteksi seperti kode OTP/secret 2FA. Penyimpanan kode 2FA akun ChatGPT bersama tidak diizinkan; gunakan kolom link buat kode untuk tautan panduan resmi.`
        );
      }

      entitlementCode = email;
      structured = {
        version: "structured_v1",
        email,
        accessCode,
        supportLink,
        notes,
      };
      fulfillmentPayload = JSON.stringify(structured);
      if (notes) internalNotes = notes;
    } else {
      // MULTILINE or TXT:
      // Auto-detect structured 3-4 pipe columns when col1 is an email & col3 is NOT an ISO date/source-only
      const parts = rawLine.split("|").map((p) => cleanColumn(p));
      const looksLikeStructuredEmailPipe =
        (parts.length === 3 || parts.length === 4) &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parts[0] ?? "");

      if (looksLikeStructuredEmailPipe) {
        const email = parts[0]!;
        const accessCode = parts[1] ?? "";
        const supportLink = parts[2] ?? "";
        const notes = parts[3] ?? "";

        if (accessCode.length < 3) {
          errors.push(`Baris ${lineNumber}: Kolom 2 (sandi aktivasi) minimal 3 karakter.`);
        }
        if (supportLink.length < 3) {
          errors.push(`Baris ${lineNumber}: Kolom 3 (link buat kode) minimal 3 karakter.`);
        }
        if (/^\d{6}$/.test(supportLink) || /^[A-Z2-7]{16,32}$/.test(supportLink)) {
          errors.push(
            `Baris ${lineNumber}: Kolom 3 terdeteksi seperti kode OTP/secret 2FA. Penyimpanan kode 2FA akun ChatGPT bersama tidak diizinkan; gunakan kolom link buat kode untuk tautan panduan resmi.`
          );
        }

        entitlementCode = email;
        structured = {
          version: "structured_v1",
          email,
          accessCode,
          supportLink,
          notes,
        };
        fulfillmentPayload = JSON.stringify(structured);
        if (notes) internalNotes = notes;
      } else {
        entitlementCode = parts[0] ?? "";
        fulfillmentPayload = parts[1] || entitlementCode;
        if (parts[2]) sourceReference = parts[2];
        if (parts[3]) expiresAt = parts[3];
      }
    }

    if (entitlementCode.length < 3) {
      errors.push(`Baris ${lineNumber}: Kode/referensi hak akses minimal 3 karakter.`);
    }
    if (fulfillmentPayload.length < 3) {
      errors.push(`Baris ${lineNumber}: Payload aktivasi minimal 3 karakter.`);
    }

    try {
      assertAuthorizedFulfillmentPayload(rawLine);
      assertAuthorizedFulfillmentPayload(fulfillmentPayload);
      assertAuthorizedFulfillmentPayload(entitlementCode);
    } catch (err) {
      errors.push(
        `Baris ${lineNumber}: ${err instanceof Error ? err.message : "Payload melanggar kebijakan kepatuhan."}`
      );
    }

    if (expiresAt) {
      const parsedDate = new Date(expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        errors.push(`Baris ${lineNumber}: Format tanggal kedaluwarsa tidak valid: ${expiresAt}`);
      } else {
        expiresAt = parsedDate.toISOString();
      }
    }

    const fingerprint = computeEntitlementFingerprint(input.productId, entitlementCode);
    const isDuplicateInBatch = seenFingerprints.has(fingerprint);
    if (isDuplicateInBatch && !allowDuplicates) {
      errors.push(`Baris ${lineNumber}: Duplikasi ditemukan dalam batch import ini.`);
    }
    seenFingerprints.add(fingerprint);

    rows.push({
      lineNumber,
      entitlementCode,
      fulfillmentPayload,
      ...(structured ? { structured } : {}),
      sourceReference,
      expiresAt,
      internalNotes,
      fingerprint,
      valid: errors.length === 0,
      errors,
      isDuplicateInBatch,
      isDuplicateInDb: false,
    });
  }

  // Check existing DB fingerprints in one query
  const fingerprints = Array.from(new Set(rows.map((r) => r.fingerprint)));
  if (fingerprints.length > 0) {
    const existing = await prisma.inventorySlot.findMany({
      where: { entitlementFingerprint: { in: fingerprints } },
      select: { entitlementFingerprint: true },
    });
    const existingSet = new Set(existing.map((e) => e.entitlementFingerprint));
    for (const row of rows) {
      if (existingSet.has(row.fingerprint)) {
        row.isDuplicateInDb = true;
        if (!allowDuplicates) {
          row.valid = false;
          row.errors.push(`Baris ${row.lineNumber}: Kode hak akses sudah terdaftar di database.`);
        }
      }
    }
  }

  const validCount = rows.filter((r) => r.valid).length;
  return {
    rows,
    summary: {
      totalLines: rows.length,
      validCount,
      invalidCount: rows.length - validCount,
      duplicateInBatchCount: rows.filter((r) => r.isDuplicateInBatch).length,
      duplicateInDbCount: rows.filter((r) => r.isDuplicateInDb).length,
      allowDuplicateLines: allowDuplicates,
    },
  };
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

/**
 * Adds manual inventory slot(s). If slotCount > 1, each individual authorized seat
 * receives a unique slot ID and unique entitlement code suffix (e.g. SEAT-1..SEAT-N).
 */
export async function addManualInventorySlots(
  input: {
    productId: string;
    sourceReference: string;
    entitlementCode: string;
    fulfillmentPayload: string;
    slotCount: number;
    allowDuplicateReference?: boolean;
    expiresAt?: string | null;
    internalNotes?: string;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) {
    throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  }
  if (!product.isActive) {
    throw new AppError("PRODUCT_INACTIVE", "Aktifkan produk kembali sebelum menambah stok.", 409);
  }

  assertAuthorizedFulfillmentPayload(input.entitlementCode);
  assertAuthorizedFulfillmentPayload(input.fulfillmentPayload);

  const allowDuplicate = Boolean(input.allowDuplicateReference);
  const batchNonce = allowDuplicate ? crypto.randomBytes(6).toString("hex") : "";

  const slotsToCreate: Array<{
    entitlementCode: string;
    fingerprint: string;
    fulfillmentPayloadEncrypted: string;
  }> = [];

  for (let idx = 1; idx <= input.slotCount; idx++) {
    const code =
      input.slotCount === 1 ? input.entitlementCode : `${input.entitlementCode}#SEAT-${idx}`;
    const fingerprint = allowDuplicate
      ? computeEntitlementFingerprint(input.productId, `${code}::${batchNonce}::${idx}`)
      : computeEntitlementFingerprint(input.productId, code);
    const payload =
      input.slotCount === 1
        ? input.fulfillmentPayload
        : `${input.fulfillmentPayload} (Authorized Seat #${idx})`;
    slotsToCreate.push({
      entitlementCode: code,
      fingerprint,
      fulfillmentPayloadEncrypted: encryptSensitive(payload),
    });
  }

  if (!allowDuplicate) {
    const existing = await prisma.inventorySlot.findMany({
      where: {
        entitlementFingerprint: { in: slotsToCreate.map((s) => s.fingerprint) },
      },
      select: { entitlementFingerprint: true },
    });
    if (existing.length > 0) {
      throw new AppError(
        "DUPLICATE_INVENTORY",
        "Satu atau lebih slot hak akses sudah terdaftar di inventaris.",
        409
      );
    }
  }

  const expiresDate = input.expiresAt ? new Date(input.expiresAt) : null;

  const result = await prisma.$transaction(async (tx) => {
    const batch = await tx.inventoryBatch.create({
      data: {
        productId: product.id,
        sourceReference: input.sourceReference,
        importFormat: "MANUAL",
        totalSlots: slotsToCreate.length,
        internalNotes: input.internalNotes ?? "",
        createdByAdminId: actor.id,
      },
    });

    const dataRows = slotsToCreate.map((s) => ({
      slotCode: generateSlotCode(product.code),
      productId: product.id,
      batchId: batch.id,
      sourceReference: input.sourceReference,
      entitlementFingerprint: s.fingerprint,
      fulfillmentPayloadEncrypted: s.fulfillmentPayloadEncrypted,
      status: InventorySlotStatus.AVAILABLE,
      expiresAt: expiresDate,
      internalNotes: input.internalNotes ?? "",
    }));

    await tx.inventorySlot.createMany({ data: dataRows });
    const createdSlots = await tx.inventorySlot.findMany({
      where: { batchId: batch.id },
      select: { id: true, slotCode: true, status: true },
    });

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "INVENTORY_MANUAL_ADDED",
        entityType: "InventoryBatch",
        entityId: batch.id,
        metadata: {
          productCode: product.code,
          sourceReference: input.sourceReference,
          slotCount: createdSlots.length,
          allowDuplicateReference: allowDuplicate,
        },
      },
      tx
    );

    return { batch, createdSlots };
  });

  return result;
}

/**
 * Commits valid rows from a bulk import preview into PostgreSQL atomically.
 * Supports allowDuplicateLines=true where each identical reference line becomes
 * an individual authorized slot with its own unique slotCode & fingerprint.
 */
export async function commitInventoryImport(
  input: {
    productId: string;
    format: "MULTILINE" | "PIPE_STRUCTURED" | "CSV" | "TXT";
    rawContent: string;
    defaultSourceReference?: string;
    defaultExpiresAt?: string | null;
    internalNotes?: string;
    allowDuplicateLines?: boolean;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const preview = await previewInventoryImport(input);
  const validRows = preview.rows.filter((r) => r.valid);

  if (validRows.length === 0) {
    throw new AppError(
      "NO_VALID_IMPORT_ROWS",
      "Tidak ada baris valid untuk diimpor. Periksa preview validasi terlebih dahulu.",
      400
    );
  }

  const product = await prisma.product.findUniqueOrThrow({ where: { id: input.productId } });
  const allowDuplicates = Boolean(input.allowDuplicateLines);
  const batchNonce = allowDuplicates ? crypto.randomBytes(6).toString("hex") : "";

  const result = await prisma.$transaction(async (tx) => {
    const batch = await tx.inventoryBatch.create({
      data: {
        productId: product.id,
        sourceReference: input.defaultSourceReference || "BULK_IMPORT",
        importFormat: input.format,
        totalSlots: validRows.length,
        internalNotes: input.internalNotes ?? "",
        createdByAdminId: actor.id,
      },
    });

    const dataRows = validRows.map((row, idx) => ({
      slotCode: generateSlotCode(product.code),
      productId: product.id,
      batchId: batch.id,
      sourceReference: row.sourceReference,
      entitlementFingerprint: allowDuplicates
        ? computeEntitlementFingerprint(
            product.id,
            `${row.entitlementCode}::${batchNonce}::${row.lineNumber}::${idx}`
          )
        : row.fingerprint,
      fulfillmentPayloadEncrypted: encryptSensitive(row.fulfillmentPayload),
      status: InventorySlotStatus.AVAILABLE,
      expiresAt: row.expiresAt ? new Date(row.expiresAt) : null,
      internalNotes: row.internalNotes,
    }));

    await tx.inventorySlot.createMany({ data: dataRows });

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "INVENTORY_BULK_IMPORTED",
        entityType: "InventoryBatch",
        entityId: batch.id,
        metadata: {
          format: input.format,
          importedCount: dataRows.length,
          skippedInvalidCount: preview.summary.invalidCount,
          allowDuplicateLines: allowDuplicates,
        },
      },
      tx
    );

    return {
      batchId: batch.id,
      importedCount: dataRows.length,
      skippedInvalidCount: preview.summary.invalidCount,
    };
  });

  return result;
}

export async function bulkUpdateInventorySlots(
  input: {
    slotIds: string[];
    action: "DISABLE" | "ENABLE" | "MARK_EXPIRED";
    reason: string;
  },
  actor: { id: string; label: string }
) {
  const slots = await prisma.inventorySlot.findMany({
    where: { id: { in: input.slotIds } },
  });

  if (slots.length === 0) {
    throw new AppError("SLOTS_NOT_FOUND", "Slot inventaris tidak ditemukan.", 404);
  }

  // Never alter slots already CLAIMED, RESERVED, or REPLACED via bulk disable/enable
  const allowedIds = slots
    .filter((s) => {
      if (input.action === "DISABLE") return s.status === InventorySlotStatus.AVAILABLE;
      if (input.action === "ENABLE") return s.status === InventorySlotStatus.DISABLED;
      if (input.action === "MARK_EXPIRED") {
        return s.status === InventorySlotStatus.AVAILABLE || s.status === InventorySlotStatus.DISABLED;
      }
      return false;
    })
    .map((s) => s.id);

  if (allowedIds.length === 0) {
    throw new AppError(
      "INVALID_SLOT_TRANSITION",
      "Tidak ada slot yang memenuhi syarat perubahan status (slot RESERVED/CLAIMED/REPLACED dilindungi).",
      400
    );
  }

  const nextStatus =
    input.action === "DISABLE"
      ? InventorySlotStatus.DISABLED
      : input.action === "ENABLE"
      ? InventorySlotStatus.AVAILABLE
      : InventorySlotStatus.EXPIRED;

  await prisma.$transaction(async (tx) => {
    await tx.inventorySlot.updateMany({
      where: { id: { in: allowedIds } },
      data: {
        status: nextStatus,
        disabledReason: input.action === "ENABLE" ? null : input.reason,
      },
    });

    await recordAuditLog(
      {
        actorType: AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: `INVENTORY_BULK_${input.action}`,
        entityType: "InventorySlot",
        metadata: { updatedCount: allowedIds.length, reason: input.reason },
      },
      tx
    );
  });

  return { updatedCount: allowedIds.length, skippedCount: slots.length - allowedIds.length };
}

const inventoryHistoryCount = { select: { reservations: true, claimSlots: true } } as const;

function canDeleteInventorySlot(slot: {
  status: InventorySlotStatus;
  claimedAt: Date | null;
  _count: { reservations: number; claimSlots: number };
}) {
  return slot.status === InventorySlotStatus.AVAILABLE
    && slot.claimedAt === null
    && slot._count.reservations === 0
    && slot._count.claimSlots === 0;
}

export async function deleteUnusedInventorySlot(slotId: string, actor: { id: string; label: string }) {
  await prisma.$transaction(async (tx) => {
    // Token issuance locks the same slot before creating a reservation.
    await tx.$queryRaw`SELECT id FROM "InventorySlot" WHERE id = ${slotId}::uuid FOR UPDATE`;
    const slot = await tx.inventorySlot.findUnique({
      where: { id: slotId },
      select: {
        slotCode: true,
        productId: true,
        status: true,
        claimedAt: true,
        _count: inventoryHistoryCount,
      },
    });
    if (!slot) throw new AppError("SLOT_NOT_FOUND", "Stok tidak ditemukan.", 404);
    if (!canDeleteInventorySlot(slot)) {
      throw new AppError(
        "SLOT_IN_USE",
        "Hanya stok tersedia tanpa riwayat reservasi atau klaim yang bisa dihapus.",
        409
      );
    }

    await tx.inventorySlot.delete({ where: { id: slotId } });
    await recordAuditLog({
      actorType: AuditActorType.ADMIN_WEB,
      actorId: actor.id,
      actorLabel: actor.label,
      action: "INVENTORY_SLOT_DELETED",
      entityType: "InventorySlot",
      entityId: slotId,
      metadata: { slotCode: slot.slotCode, productId: slot.productId },
    }, tx);
  });
}

export async function listInventorySlots(params: {
  page?: number;
  pageSize?: number;
  productId?: string;
  status?: string;
  search?: string;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where: Prisma.InventorySlotWhereInput = {};
  if (params.productId) where.productId = params.productId;
  if (params.status) where.status = params.status as InventorySlotStatus;
  if (params.search) {
    where.OR = [
      { slotCode: { contains: params.search, mode: "insensitive" } },
      { sourceReference: { contains: params.search, mode: "insensitive" } },
      { internalNotes: { contains: params.search, mode: "insensitive" } },
    ];
  }

  const allowedSort = new Set(["createdAt", "expiresAt", "status", "slotCode"]);
  const sortField = allowedSort.has(params.sortBy ?? "") ? params.sortBy! : "createdAt";

  const [items, total] = await Promise.all([
    prisma.inventorySlot.findMany({
      where,
      select: {
        id: true,
        slotCode: true,
        productId: true,
        batchId: true,
        sourceReference: true,
        status: true,
        expiresAt: true,
        internalNotes: true,
        claimedAt: true,
        disabledReason: true,
        createdAt: true,
        product: { select: { id: true, code: true, name: true } },
        _count: inventoryHistoryCount,
      },
      orderBy: { [sortField]: params.sortOrder ?? "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.inventorySlot.count({ where }),
  ]);

  return {
    items: items.map(({ _count, ...slot }) => ({
      ...slot,
      canDelete: canDeleteInventorySlot({ ...slot, _count }),
    })),
    total,
    page,
    pageSize,
  };
}
