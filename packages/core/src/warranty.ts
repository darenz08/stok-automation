import {
  prisma,
  AuditActorType,
  ClaimTransactionStatus,
  InventorySlotStatus,
  WarrantyRequestStatus,
} from "@home-digital/database";
import { getEnv } from "@home-digital/config";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";
import { enqueueNotification } from "./notification.js";
import { issueClaimTokenInTransaction, sweepExpiredTokensAndReservations } from "./token.js";

/**
 * Processes an authorized warranty replacement for a previous claim:
 * - Verifies warranty window and max replacement count (prevents unauthorized repeated replacements)
 * - Marks old slots as REPLACED (never hard-deletes)
 * - Explicitly distinguishes local revocation vs external provider revocation
 * - Issues a fresh replacement ClaimToken with newly reserved stock
 * - Records WarrantyRequest, ReplacementHistory, AuditLog, and a website notification
 */
export async function issueWarrantyReplacement(
  input: {
    originalClaimId: string;
    reason: string;
    issueCategory: string;
    externalProviderRevoked: boolean;
    externalProviderNote?: string;
    replacementTtlHours: number;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const maxReplacements = getEnv().MAX_WARRANTY_REPLACEMENTS_PER_CLAIM;

  await sweepExpiredTokensAndReservations();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ClaimTransaction" WHERE id = ${input.originalClaimId}::uuid FOR UPDATE`;
    const originalClaim = await tx.claimTransaction.findUnique({
      where: { id: input.originalClaimId },
      include: {
        claimToken: { include: { product: true } },
        slots: { include: { inventorySlot: true } },
      },
    });

    if (!originalClaim) {
      throw new AppError("CLAIM_NOT_FOUND", "Data klaim lama tidak ditemukan.", 404);
    }

    if (originalClaim.replacementCount >= maxReplacements) {
      throw new AppError(
        "WARRANTY_LIMIT_REACHED",
        `Batas penggantian garansi (${maxReplacements}x) untuk klaim ${originalClaim.claimReference} sudah tercapai.`,
        409
      );
    }

    if (originalClaim.warrantyExpiresAt && originalClaim.warrantyExpiresAt < new Date()) {
      throw new AppError(
        "WARRANTY_EXPIRED",
        `Masa garansi untuk klaim ${originalClaim.claimReference} telah berakhir.`,
        410
      );
    }

    // Generate fresh replacement token (atomically checks and reserves available FIFO stock)
    const replacementToken = await issueClaimTokenInTransaction(
      tx,
      {
        productId: originalClaim.claimToken.productId,
        slotCount: originalClaim.claimToken.slotCount,
        ttlHours: input.replacementTtlHours,
        customerReference: originalClaim.claimToken.customerReference,
        verifiedPaymentRef: `WARRANTY-${originalClaim.claimReference}`,
        notes: `Penggantian garansi untuk ${originalClaim.claimReference}: ${input.reason}`,
      },
      actor
    );

    const oldSlotIds = originalClaim.slots.map((s) => s.inventorySlotId);
    const now = new Date();

    const warranty = await tx.warrantyRequest.create({
      data: {
        claimTransactionId: originalClaim.id,
        issueCategory: input.issueCategory,
        reason: input.reason,
        status: WarrantyRequestStatus.REPLACED,
        localAccessRevoked: true,
        externalProviderRevoked: input.externalProviderRevoked,
        externalProviderNote:
          input.externalProviderNote ||
          (input.externalProviderRevoked
            ? "Admin mengonfirmasi pencabutan akses eksternal."
            : "Hanya pencabutan lokal. Akses pada penyedia layanan eksternal TIDAK otomatis dicabut."),
        handledByAdminId: actor.id,
        resolvedAt: now,
      },
    });

    const history = await tx.replacementHistory.create({
      data: {
        warrantyRequestId: warranty.id,
        originalClaimId: originalClaim.id,
        replacementTokenId: replacementToken.id,
        issuedByAdminId: actor.id,
        reason: input.reason,
        localSlotRevoked: true,
        externalProviderRevoked: input.externalProviderRevoked,
        externalProviderNote: warranty.externalProviderNote,
      },
    });

    await tx.claimTransaction.update({
      where: { id: originalClaim.id },
      data: {
        status: ClaimTransactionStatus.REPLACED,
        replacementCount: { increment: 1 },
      },
    });

    if (oldSlotIds.length > 0) {
      await tx.inventorySlot.updateMany({
        where: { id: { in: oldSlotIds } },
        data: { status: InventorySlotStatus.REPLACED },
      });
    }

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "WARRANTY_REPLACEMENT_ISSUED",
        entityType: "ReplacementHistory",
        entityId: history.id,
        metadata: {
          originalClaimReference: originalClaim.claimReference,
          replacementTokenPrefix: replacementToken.tokenPrefix,
          reason: input.reason,
          localSlotRevoked: true,
          externalProviderRevoked: input.externalProviderRevoked,
        },
      },
      tx
    );

    await enqueueNotification(
      {
        dedupeKey: `replacement-issued-${history.id}`,
        eventType: "REPLACEMENT_ISSUED",
        title: "Penggantian Garansi Diterbitkan",
        body: `Klaim Lama: ${originalClaim.claimReference}\nKategori: ${input.issueCategory}\nAlasan: ${input.reason}\nPencabutan Eksternal: ${
          input.externalProviderRevoked ? "Ya (dikonfirmasi admin)" : "Belum (hanya lokal)"
        }\nAdmin: ${actor.label}`,
      },
      tx
    );

    return { warrantyRequest: warranty, replacementHistory: history, replacementToken };
  });
}

export async function listWarrantyReplacements(params: { page?: number; pageSize?: number }) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;

  const [items, total] = await Promise.all([
    prisma.replacementHistory.findMany({
      include: {
        originalClaim: {
          select: {
            id: true,
            claimReference: true,
            customerEmail: true,
            claimedAt: true,
            claimToken: {
              select: { product: { select: { name: true, code: true } } },
            },
          },
        },
        replacementToken: {
          select: { id: true, tokenPrefix: true, status: true, expiresAt: true },
        },
        issuedByAdmin: { select: { name: true, email: true } },
        warrantyRequest: { select: { issueCategory: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.replacementHistory.count(),
  ]);

  return { items, total, page, pageSize };
}
