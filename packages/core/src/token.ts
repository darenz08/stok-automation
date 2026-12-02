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
type TokenInput = {
  productId: string;
  slotCount: number;
  ttlHours: number;
  customerReference?: string;
  verifiedPaymentRef?: string;
  notes?: string;
};

type TokenActor = { id: string; label: string; type?: AuditActorType };

export async function generateSingleClaimToken(input: TokenInput, actor: TokenActor): Promise<CreatedTokenResult> {
  await sweepExpiredTokensAndReservations();
  return prisma.$transaction((tx) => issueClaimTokenInTransaction(tx, input, actor));
}

export async function issueClaimTokenInTransaction(
  tx: Prisma.TransactionClient,
  input: TokenInput,
  actor: TokenActor
): Promise<CreatedTokenResult> {
  const [token] = await issueClaimTokens(tx, input, actor);
  return token!;
}

async function issueClaimTokens(
  tx: Prisma.TransactionClient,
  input: TokenInput,
  actor: TokenActor,
  quantity = 1,
  bulk = false
): Promise<CreatedTokenResult[]> {
  // Serialize stock allocation for the same product across issuers.
  await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${input.productId}::uuid FOR NO KEY UPDATE`;
  const product = await tx.product.findUnique({ where: { id: input.productId } });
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

  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.ttlHours * 3600 * 1000);
  const appUrl = getEnv().APP_URL.replace(/\/+$/, "");
  const totalSlots = quantity * input.slotCount;
  // Row-level locking with FIFO + nearest expiry priority
  const lockedSlots = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "InventorySlot"
    WHERE "productId" = ${product.id}::uuid
      AND "status" = 'AVAILABLE'::"InventorySlotStatus"
      AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
    ORDER BY "expiresAt" ASC NULLS LAST, "createdAt" ASC
    LIMIT ${totalSlots}
    FOR UPDATE SKIP LOCKED
  `;

  if (lockedSlots.length < totalSlots) {
    throw new AppError(
      "INSUFFICIENT_STOCK",
      `Stok tersedia tidak mencukupi. Dibutuhkan ${totalSlots} slot, tersedia ${lockedSlots.length} slot.`,
      409
    );
  }

  const results: CreatedTokenResult[] = [];
  for (let index = 0; index < quantity; index++) {
    const { rawToken, tokenHash, tokenPrefix } = generateClaimToken();
    const slotIds = lockedSlots
      .slice(index * input.slotCount, (index + 1) * input.slotCount)
      .map((slot) => slot.id);
    const customerReference = bulk && input.customerReference
      ? `${input.customerReference} #${index + 1}`
      : input.customerReference ?? "";
    const verifiedPaymentRef = bulk && input.verifiedPaymentRef
      ? `${input.verifiedPaymentRef}-B${index + 1}`
      : input.verifiedPaymentRef ?? "";

    const token = await tx.claimToken.create({
      data: {
        tokenHash,
        tokenPrefix,
        productId: product.id,
        slotCount: input.slotCount,
        status: ClaimTokenStatus.ACTIVE,
        customerReference,
        verifiedPaymentRef,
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
          verifiedPaymentRef,
        },
      },
      tx
    );

    await enqueueNotification(
      {
        dedupeKey: `token-created-${token.id}`,
        eventType: "TOKEN_CREATED",
        title: "Claim Token Dibuat",
        body: `Produk: ${product.name}\nSlot: ${input.slotCount}\nRef Pembayaran: ${verifiedPaymentRef || "-"}\nKedaluwarsa: ${formatJakartaDateTime(expiresAt)}\nOleh: ${actor.label}`,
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

    results.push({
      id: token.id,
      tokenPrefix: token.tokenPrefix,
      rawToken,
      claimUrl: `${appUrl}/claim/${rawToken}`,
      productId: product.id,
      productName: product.name,
      slotCount: token.slotCount,
      expiresAt: token.expiresAt,
      verifiedPaymentRef: token.verifiedPaymentRef,
      customerReference: token.customerReference,
    });
  }
  return results;
}

export async function generateBulkClaimTokens(
  input: TokenInput & { quantity: number },
  actor: TokenActor
): Promise<CreatedTokenResult[]> {
  const suffixLength = String(input.quantity).length + 2;
  if ((input.verifiedPaymentRef && input.verifiedPaymentRef.length + suffixLength > 160) ||
      (input.customerReference && input.customerReference.length + suffixLength > 160)) {
    throw new AppError("BULK_REFERENCE_TOO_LONG", "Referensi terlalu panjang setelah nomor urut batch ditambahkan.", 400);
  }
  await sweepExpiredTokensAndReservations();
  return prisma.$transaction(
    (tx) => issueClaimTokens(tx, input, actor, input.quantity, true),
    { timeout: 30_000 }
  );
}

export async function revokeClaimToken(
  tokenId: string,
  reason: string,
  actor: { id: string; label: string; type?: AuditActorType }
) {
  return prisma.$transaction((tx) => revokeClaimTokenInTransaction(tx, tokenId, reason, actor));
}

async function revokeClaimTokenInTransaction(
  tx: Prisma.TransactionClient,
  tokenId: string,
  reason: string,
  actor: TokenActor
) {
  const now = new Date();
  await tx.$queryRaw`SELECT id FROM "ClaimToken" WHERE id = ${tokenId}::uuid FOR UPDATE`;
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
  await sweepExpiredTokensAndReservations();
  return prisma.$transaction(async (tx) => {
    const { token: existing } = await revokeClaimTokenInTransaction(
      tx,
      tokenId,
      `LOST_TOKEN_REPLACEMENT: ${reason}`.slice(0, 300),
      actor
    );

    const remainingHours = Math.max(
      1,
      Math.ceil((existing.expiresAt.getTime() - Date.now()) / (3600 * 1000))
    );

    const newToken = await issueClaimTokenInTransaction(
      tx,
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

    await tx.claimToken.update({
      where: { id: existing.id },
      data: { replacedByTokenId: newToken.id },
    });

    return newToken;
  });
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
