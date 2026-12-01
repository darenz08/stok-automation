import crypto from "node:crypto";
import { prisma, InventorySlotStatus, AuditActorType, Prisma } from "@home-digital/database";
import {
  encryptSensitive,
  sha256Hex,
  assertAuthorizedFulfillmentPayload,
} from "@home-digital/security";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";

export interface ParsedImportRow {
  lineNumber: number;
  entitlementCode: string;
  fulfillmentPayload: string;
  sourceReference: string;
  expiresAt: string | null;
  internalNotes: string;
  fingerprint: string;
  valid: boolean;
  errors: string[];
  isDuplicateInBatch: boolean;
  isDuplicateInDb: boolean;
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
  format: "MULTILINE" | "CSV" | "TXT";
  rawContent: string;
  defaultSourceReference?: string;
  defaultExpiresAt?: string | null;
  internalNotes?: string;
}): Promise<{
  rows: ParsedImportRow[];
  summary: {
    totalLines: number;
    validCount: number;
    invalidCount: number;
    duplicateInBatchCount: number;
    duplicateInDbCount: number;
  };
}> {
  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) {
    throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  }

  const lines = input.rawContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  const seenFingerprints = new Set<string>();
  const rows: ParsedImportRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    // Skip CSV header row if present
    if (
      i === 0 &&
      input.format === "CSV" &&
      /^entitlement_?code/i.test(rawLine)
    ) {
      continue;
    }

    const errors: string[] = [];
    let entitlementCode = "";
    let fulfillmentPayload = "";
    let sourceReference = input.defaultSourceReference || "BULK_IMPORT";
    let expiresAt: string | null = input.defaultExpiresAt ?? null;
    let internalNotes = input.internalNotes ?? "";

    if (input.format === "CSV") {
      // Columns: entitlementCode,fulfillmentPayload,sourceReference,expiresAt,internalNotes
      const cols = parseCsvLine(rawLine);
      entitlementCode = (cols[0] ?? "").trim();
      fulfillmentPayload = (cols[1] ?? entitlementCode).trim();
      if (cols[2]?.trim()) sourceReference = cols[2].trim();
      if (cols[3]?.trim()) expiresAt = cols[3].trim();
      if (cols[4]?.trim()) internalNotes = cols[4].trim();
    } else {
      // MULTILINE or TXT: either "CODE | PAYLOAD | SOURCE | EXPIRES_ISO" or single value
      const parts = rawLine.split("|").map((p) => p.trim());
      entitlementCode = parts[0] ?? "";
      fulfillmentPayload = parts[1] || entitlementCode;
      if (parts[2]) sourceReference = parts[2];
      if (parts[3]) expiresAt = parts[3];
    }

    if (entitlementCode.length < 3) {
      errors.push("Kode hak akses minimal 3 karakter.");
    }
    if (fulfillmentPayload.length < 3) {
      errors.push("Payload aktivasi minimal 3 karakter.");
    }

    try {
      assertAuthorizedFulfillmentPayload(fulfillmentPayload);
      assertAuthorizedFulfillmentPayload(entitlementCode);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "Payload melanggar kebijakan kepatuhan.");
    }

    if (expiresAt) {
      const parsedDate = new Date(expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        errors.push(`Format tanggal kedaluwarsa tidak valid: ${expiresAt}`);
      } else {
        expiresAt = parsedDate.toISOString();
      }
    }

    const fingerprint = computeEntitlementFingerprint(input.productId, entitlementCode);
    const isDuplicateInBatch = seenFingerprints.has(fingerprint);
    if (isDuplicateInBatch) {
      errors.push("Duplikasi ditemukan dalam batch import ini.");
    }
    seenFingerprints.add(fingerprint);

    rows.push({
      lineNumber: i + 1,
      entitlementCode,
      fulfillmentPayload,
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
  const fingerprints = rows.map((r) => r.fingerprint);
  if (fingerprints.length > 0) {
    const existing = await prisma.inventorySlot.findMany({
      where: { entitlementFingerprint: { in: fingerprints } },
      select: { entitlementFingerprint: true },
    });
    const existingSet = new Set(existing.map((e) => e.entitlementFingerprint));
    for (const row of rows) {
      if (existingSet.has(row.fingerprint)) {
        row.isDuplicateInDb = true;
        row.valid = false;
        row.errors.push("Kode hak akses sudah terdaftar di database.");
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
    expiresAt?: string | null;
    internalNotes?: string;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product) {
    throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  }

  assertAuthorizedFulfillmentPayload(input.entitlementCode);
  assertAuthorizedFulfillmentPayload(input.fulfillmentPayload);

  const slotsToCreate: Array<{
    entitlementCode: string;
    fingerprint: string;
    fulfillmentPayloadEncrypted: string;
  }> = [];

  for (let idx = 1; idx <= input.slotCount; idx++) {
    const code =
      input.slotCount === 1 ? input.entitlementCode : `${input.entitlementCode}#SEAT-${idx}`;
    const fingerprint = computeEntitlementFingerprint(input.productId, code);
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

    const createdSlots = [];
    for (const s of slotsToCreate) {
      const slot = await tx.inventorySlot.create({
        data: {
          slotCode: generateSlotCode(product.code),
          productId: product.id,
          batchId: batch.id,
          sourceReference: input.sourceReference,
          entitlementFingerprint: s.fingerprint,
          fulfillmentPayloadEncrypted: s.fulfillmentPayloadEncrypted,
          status: InventorySlotStatus.AVAILABLE,
          expiresAt: expiresDate,
          internalNotes: input.internalNotes ?? "",
        },
      });
      createdSlots.push(slot);
    }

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
 */
export async function commitInventoryImport(
  input: {
    productId: string;
    format: "MULTILINE" | "CSV" | "TXT";
    rawContent: string;
    defaultSourceReference?: string;
    defaultExpiresAt?: string | null;
    internalNotes?: string;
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

    const createdIds: string[] = [];
    for (const row of validRows) {
      const slot = await tx.inventorySlot.create({
        data: {
          slotCode: generateSlotCode(product.code),
          productId: product.id,
          batchId: batch.id,
          sourceReference: row.sourceReference,
          entitlementFingerprint: row.fingerprint,
          fulfillmentPayloadEncrypted: encryptSensitive(row.fulfillmentPayload),
          status: InventorySlotStatus.AVAILABLE,
          expiresAt: row.expiresAt ? new Date(row.expiresAt) : null,
          internalNotes: row.internalNotes,
        },
      });
      createdIds.push(slot.id);
    }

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
          importedCount: createdIds.length,
          skippedInvalidCount: preview.summary.invalidCount,
        },
      },
      tx
    );

    return {
      batchId: batch.id,
      importedCount: createdIds.length,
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
      },
      orderBy: { [sortField]: params.sortOrder ?? "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.inventorySlot.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
