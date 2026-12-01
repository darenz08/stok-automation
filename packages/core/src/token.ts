import {
  prisma,
  ClaimTokenStatus,
  InventorySlotStatus,
  StockReservationStatus,
  AuditActorType,
  Prisma,
} from "@home-digital/database";
import { getEnv, formatJakartaDateTime } from "@home-digital/config";
import { generateClaimToken } from "@home-digital/security";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";
import { enqueueNotification } from "./notification.js";

export interface CreatedTokenResult {
  id: string;
  tokenPrefix: string;
  rawToken: string;
  claimUrl: string;
  productId: string;
  productName: string;
  slotCount: number;
  expiresAt: Date;
  verifiedPaymentRef: string;
  customerReference: string;
}

/**
 * Releases expired ACTIVE tokens and their ACTIVE stock reservations atomically.
 * Also marks expired AVAILABLE slots as EXPIRED.
 */
export async function sweepExpiredTokensAndReservations(): Promise<{
  expiredTokens: number;
  releasedSlots: number;
  expiredSlots: number;
}> {
  const now = new Date();

  const expiredSlotsRes = await prisma.inventorySlot.updateMany({
    where: {
      status: InventorySlotStatus.AVAILABLE,
      expiresAt: { lte: now },
    },
    data: { status: InventorySlotStatus.EXPIRED },
  });

  const expiredTokens = await prisma.claimToken.findMany({
    where: {
      status: ClaimTokenStatus.ACTIVE,
      expiresAt: { lte: now },
    },
    include: {
      reservations: {
        where: { status: StockReservationStatus.ACTIVE },
      },
    },
    take: 100,
  });

  let releasedSlots = 0;
  for (const token of expiredTokens) {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.claimToken.updateMany({
        where: { id: token.id, status: ClaimTokenStatus.ACTIVE },
        data: { status: ClaimTokenStatus.EXPIRED },
      });
      if (updated.count === 0) return;

      const slotIds = token.reservations.map((r) => r.inventorySlotId);
      if (slotIds.length > 0) {
        await tx.stockReservation.updateMany({
          where: { claimTokenId: token.id, status: StockReservationStatus.ACTIVE },
          data: {
            status: StockReservationStatus.EXPIRED,
            releasedAt: now,
            releaseReason: "TOKEN_EXPIRED",
          },
        });

        // Release slot back to AVAILABLE (or EXPIRED if slot itself expired)
        const slots = await tx.inventorySlot.findMany({
          where: { id: { in: slotIds }, status: InventorySlotStatus.RESERVED },
          select: { id: true, expiresAt: true },
        });
        for (const s of slots) {
          const nextStatus =
            s.expiresAt && s.expiresAt <= now
              ? InventorySlotStatus.EXPIRED
              : InventorySlotStatus.AVAILABLE;
          await tx.inventorySlot.update({
            where: { id: s.id },
            data: { status: nextStatus },
          });
          releasedSlots++;
        }

        await enqueueNotification(
          {
            dedupeKey: `reservation-released-${token.id}`,
            eventType: "RESERVATION_RELEASED",
            title: "Reservasi Stok Dilepaskan (Token Kedaluwarsa)",
            body: `Token ${token.tokenPrefix}... kedaluwarsa. ${slotIds.length} slot dikembalikan ke stok tersedia.`,
          },
          tx
        );
      }
    });
  }

  return {
    expiredTokens: expiredTokens.length,
    releasedSlots,
    expiredSlots: expiredSlotsRes.count,
  };
}

/**
 * Generates a single claim token and atomically reserves FIFO inventory slots
 * using PostgreSQL row-level locking (FOR UPDATE SKIP LOCKED).
 * Never allows creating tokens exceeding available stock.
 */
export async function generateSingleClaimToken(
  input: {
    productId: string;
    slotCount: number;
    ttlHours: number;
    customerReference?: string;
    verifiedPaymentRef: string;
    notes?: string;
  },
  actor: { id: string; label: string; type?: AuditActorType }
): Promise<CreatedTokenResult> {
  // First release any expired reservations so stock count is accurate
  await sweepExpiredTokensAndReservations();

  const product = await prisma.product.findUnique({ where: { id: input.productId } });
  if (!product || !product.isActive) {
    throw new AppError("PRODUCT_UNAVAILABLE", "Produk tidak ditemukan atau nonaktif.", 404);
  }
  if (input.slotCount < 1 || input.slotCount > product.maxSlotsPerToken) {
    throw new AppError(
      "INVALID_SLOT_COUNT",
      `Jumlah slot per token untuk produk ini harus antara 1 sampai ${product.maxSlotsPerToken}.`,
      400
    );
  }

  const { rawToken, tokenHash, tokenPrefix } = generateClaimToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.ttlHours * 3600 * 1000);
  const appUrl = getEnv().APP_URL.replace(/\/+$/, "");

  const created = await prisma.$transaction(async (tx) => {
    // Row-level locking with FIFO + nearest expiry priority
    const lockedSlots = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "InventorySlot"
      WHERE "productId" = ${product.id}::uuid
        AND "status" = 'AVAILABLE'::"InventorySlotStatus"
        AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
      ORDER BY "expiresAt" ASC NULLS LAST, "createdAt" ASC
      LIMIT ${input.slotCount}
      FOR UPDATE SKIP LOCKED
    `;

    if (lockedSlots.length < input.slotCount) {
      throw new AppError(
        "INSUFFICIENT_STOCK",
        `Stok tersedia tidak mencukupi. Dibutuhkan ${input.slotCount} slot, tersedia ${lockedSlots.length} slot.`,
        409
      );
    }

    const slotIds = lockedSlots.map((s) => s.id);

    const token = await tx.claimToken.create({
      data: {
        tokenHash,
        tokenPrefix,
        productId: product.id,
        slotCount: input.slotCount,
        status: ClaimTokenStatus.ACTIVE,
        customerReference: input.customerReference ?? "",
        verifiedPaymentRef: input.verifiedPaymentRef,
        notes: input.notes ?? "",
        expiresAt,
        createdByAdminId: actor.id,
      },
    });

    await tx.inventorySlot.updateMany({
      where: { id: { in: slotIds } },
      data: { status: InventorySlotStatus.RESERVED },
    });

    await tx.stockReservation.createMany({
      data: slotIds.map((slotId) => ({
        claimTokenId: token.id,
        inventorySlotId: slotId,
        status: StockReservationStatus.ACTIVE,
        expiresAt,
      })),
    });

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "CLAIM_TOKEN_CREATED",
        entityType: "ClaimToken",
        entityId: token.id,
        metadata: {
          tokenPrefix,
          productCode: product.code,
          slotCount: input.slotCount,
          verifiedPaymentRef: input.verifiedPaymentRef,
        },
      },
      tx
    );

    await enqueueNotification(
      {
        dedupeKey: `token-created-${token.id}`,
        eventType: "TOKEN_CREATED",
        title: "Claim Token Dibuat",
        body: `Produk: ${product.name}\nSlot: ${input.slotCount}\nRef Pembayaran: ${input.verifiedPaymentRef}\nKedaluwarsa: ${formatJakartaDateTime(expiresAt)}\nOleh: ${actor.label}`,
      },
      tx
    );

    // Check low stock alert
    const remainingAvailable = await tx.inventorySlot.count({
      where: {
        productId: product.id,
        status: InventorySlotStatus.AVAILABLE,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });

    if (remainingAvailable <= product.lowStockThreshold) {
      const dayKey = now.toISOString().slice(0, 10);
      await enqueueNotification(
        {
          dedupeKey: `low-stock-${product.id}-${dayKey}-${remainingAvailable}`,
          eventType: "LOW_STOCK",
          title: "Peringatan Stok Hampir Habis",
          body: `Produk ${product.name} (${product.code}) tersisa ${remainingAvailable} slot tersedia (ambang batas: ${product.lowStockThreshold}).`,
        },
        tx
      );
    }

    return token;
  });

  return {
    id: created.id,
    tokenPrefix: created.tokenPrefix,
    rawToken,
    claimUrl: `${appUrl}/claim/${rawToken}`,
    productId: product.id,
    productName: product.name,
    slotCount: created.slotCount,
    expiresAt: created.expiresAt,
    verifiedPaymentRef: created.verifiedPaymentRef,
    customerReference: created.customerReference,
  };
}

export async function generateBulkClaimTokens(
  input: {
    productId: string;
    quantity: number;
    slotCount: number;
    ttlHours: number;
    customerReference?: string;
    verifiedPaymentRef: string;
    notes?: string;
  },
  actor: { id: string; label: string; type?: AuditActorType }
): Promise<CreatedTokenResult[]> {
  await sweepExpiredTokensAndReservations();

  // Pre-check total required stock before generating any token
  const totalRequired = input.quantity * input.slotCount;
  const availableCount = await prisma.inventorySlot.count({
    where: {
      productId: input.productId,
      status: InventorySlotStatus.AVAILABLE,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });

  if (availableCount < totalRequired) {
    throw new AppError(
      "INSUFFICIENT_STOCK",
      `Stok tidak mencukupi untuk bulk token. Dibutuhkan ${totalRequired} slot, tersedia ${availableCount} slot.`,
      409
    );
  }

  const results: CreatedTokenResult[] = [];
  for (let i = 1; i <= input.quantity; i++) {
    const token = await generateSingleClaimToken(
      {
        productId: input.productId,
        slotCount: input.slotCount,
        ttlHours: input.ttlHours,
        customerReference: input.customerReference
          ? `${input.customerReference} #${i}`
          : "",
        verifiedPaymentRef: `${input.verifiedPaymentRef}-B${i}`,
        notes: input.notes,
      },
      actor
    );
    results.push(token);
  }
  return results;
}

export async function revokeClaimToken(
  tokenId: string,
  reason: string,
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const token = await tx.claimToken.findUnique({
      where: { id: tokenId },
      include: { reservations: { where: { status: StockReservationStatus.ACTIVE } } },
    });

    if (!token) {
      throw new AppError("TOKEN_NOT_FOUND", "Token tidak ditemukan.", 404);
    }
    if (token.status !== ClaimTokenStatus.ACTIVE) {
      throw new AppError(
        "TOKEN_NOT_ACTIVE",
        `Token tidak dapat dibatalkan karena status saat ini adalah ${token.status}.`,
        409
      );
    }

    const updated = await tx.claimToken.update({
      where: { id: token.id },
      data: {
        status: ClaimTokenStatus.REVOKED,
        revokedByAdminId: actor.id,
        revokedAt: now,
        revokedReason: reason,
      },
    });

    const slotIds = token.reservations.map((r) => r.inventorySlotId);
    if (slotIds.length > 0) {
      await tx.stockReservation.updateMany({
        where: { claimTokenId: token.id, status: StockReservationStatus.ACTIVE },
        data: {
          status: StockReservationStatus.RELEASED,
          releasedAt: now,
          releaseReason: reason,
        },
      });

      await tx.inventorySlot.updateMany({
        where: { id: { in: slotIds }, status: InventorySlotStatus.RESERVED },
        data: { status: InventorySlotStatus.AVAILABLE },
      });
    }

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "CLAIM_TOKEN_REVOKED",
        entityType: "ClaimToken",
        entityId: token.id,
        metadata: { tokenPrefix: token.tokenPrefix, reason, releasedSlots: slotIds.length },
      },
      tx
    );

    await enqueueNotification(
      {
        dedupeKey: `token-revoked-${token.id}`,
        eventType: "RESERVATION_RELEASED",
        title: "Token Dibatalkan & Reservasi Dilepaskan",
        body: `Token ${token.tokenPrefix}... dibatalkan oleh ${actor.label}.\nAlasan: ${reason}\nSlot dikembalikan: ${slotIds.length}`,
      },
      tx
    );

    return { token: updated, releasedSlots: slotIds.length };
  });

  return result;
}

/**
 * Replaces a lost ACTIVE token by revoking the old token, releasing its reservation,
 * and issuing a brand-new token with fresh CSPRNG entropy.
 */
export async function replaceLostClaimToken(
  tokenId: string,
  reason: string,
  ttlHours: number | undefined,
  actor: { id: string; label: string; type?: AuditActorType }
): Promise<CreatedTokenResult> {
  const existing = await prisma.claimToken.findUnique({ where: { id: tokenId } });
  if (!existing) {
    throw new AppError("TOKEN_NOT_FOUND", "Token tidak ditemukan.", 404);
  }
  if (existing.status !== ClaimTokenStatus.ACTIVE) {
    throw new AppError(
      "TOKEN_NOT_ACTIVE",
      "Hanya token berstatus ACTIVE yang dapat diterbitkan ulang.",
      409
    );
  }

  await revokeClaimToken(tokenId, `LOST_TOKEN_REPLACEMENT: ${reason}`, actor);

  const remainingHours = Math.max(
    1,
    Math.ceil((existing.expiresAt.getTime() - Date.now()) / (3600 * 1000))
  );

  const newToken = await generateSingleClaimToken(
    {
      productId: existing.productId,
      slotCount: existing.slotCount,
      ttlHours: ttlHours ?? remainingHours,
      customerReference: existing.customerReference,
      verifiedPaymentRef: existing.verifiedPaymentRef,
      notes: `Pengganti token hilang (${existing.tokenPrefix}...): ${reason}`,
    },
    actor
  );

  await prisma.claimToken.update({
    where: { id: existing.id },
    data: { replacedByTokenId: newToken.id },
  });

  return newToken;
}

export async function listClaimTokens(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  productId?: string;
  search?: string;
}) {
  await sweepExpiredTokensAndReservations();

  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where: Prisma.ClaimTokenWhereInput = {};
  if (params.status) where.status = params.status as ClaimTokenStatus;
  if (params.productId) where.productId = params.productId;
  if (params.search) {
    where.OR = [
      { tokenPrefix: { contains: params.search, mode: "insensitive" } },
      { verifiedPaymentRef: { contains: params.search, mode: "insensitive" } },
      { customerReference: { contains: params.search, mode: "insensitive" } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.claimToken.findMany({
      where,
      select: {
        id: true,
        tokenPrefix: true,
        productId: true,
        slotCount: true,
        status: true,
        customerReference: true,
        verifiedPaymentRef: true,
        notes: true,
        expiresAt: true,
        claimedAt: true,
        revokedAt: true,
        revokedReason: true,
        createdAt: true,
        product: { select: { id: true, code: true, name: true, activationMode: true } },
        createdByAdmin: { select: { id: true, name: true, email: true } },
        claimTransaction: { select: { id: true, claimReference: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.claimToken.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
