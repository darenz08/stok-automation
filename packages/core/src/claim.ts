import crypto from "node:crypto";
import {
  prisma,
  ActivationMode,
  ActivationRequestStatus,
  AuditActorType,
  ClaimTokenStatus,
  ClaimTransactionStatus,
  InventorySlotStatus,
  StockReservationStatus,
  Prisma,
} from "@home-digital/database";
import {
  sha256Hex,
  decryptSensitive,
  signClaimReceipt,
  verifyClaimReceipt,
} from "@home-digital/security";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";
import { enqueueNotification } from "./notification.js";
import { tryParseStructuredPayload, StructuredFulfillmentData } from "./inventory.js";

export interface DecryptedFulfillmentItem {
  slotCode: string;
  payload: string;
  structured?: StructuredFulfillmentData;
}

function buildFulfillmentItem(slotCode: string, encryptedPayload: string): DecryptedFulfillmentItem {
  const plaintext = decryptSensitive(encryptedPayload);
  const structured = tryParseStructuredPayload(plaintext);
  return structured ? { slotCode, payload: plaintext, structured } : { slotCode, payload: plaintext };
}

function generateClaimReference(): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `CLM-${datePart}-${rand}`;
}

export interface ClaimLookupResponse {
  status:
    | "READY_TO_CLAIM"
    | "ALREADY_CLAIMED_AUTHORIZED"
    | "ALREADY_CLAIMED"
    | "EXPIRED"
    | "REVOKED"
    | "INVALID";
  product?: {
    name: string;
    description: string;
    activationMode: ActivationMode;
    activationInstructions: string;
    warrantyDays: number;
  };
  slotCount?: number;
  expiresAt?: string;
  claimDetails?: {
    claimId: string;
    claimReference: string;
    status: ClaimTransactionStatus;
    claimedAt: string;
    warrantyExpiresAt: string | null;
    activationStatus: ActivationRequestStatus | null;
    activationProof: string | null;
    fulfillmentItems: DecryptedFulfillmentItem[];
  };
}

/**
 * STRICTLY READ-ONLY lookup for GET /claim/[token] or GET /api/claim/lookup.
 * Never mutates stock, reservations, or token status. Safe against link previews and refreshes.
 */
export async function lookupClaimToken(
  rawToken: string,
  receiptCookieValue?: string
): Promise<ClaimLookupResponse> {
  if (!rawToken || rawToken.length < 16) {
    return { status: "INVALID" };
  }

  const tokenHash = sha256Hex(rawToken.trim());
  const token = await prisma.claimToken.findUnique({
    where: { tokenHash },
    include: {
      product: true,
      claimTransaction: {
        include: {
          activationRequest: true,
          slots: {
            include: { inventorySlot: true },
          },
        },
      },
    },
  });

  if (!token) {
    return { status: "INVALID" };
  }

  const productInfo = {
    name: token.product.name,
    description: token.product.description,
    activationMode: token.product.activationMode,
    activationInstructions: token.product.activationInstructions,
    warrantyDays: token.product.warrantyDays,
  };

  if (token.status === ClaimTokenStatus.REVOKED) {
    return { status: "REVOKED", product: productInfo };
  }

  if (token.status === ClaimTokenStatus.CLAIMED && token.claimTransaction) {
    // Check if caller holds the authorized signed receipt cookie for this claim
    const receipt = receiptCookieValue ? verifyClaimReceipt(receiptCookieValue) : null;
    if (receipt && receipt.claimId === token.claimTransaction.id && receipt.tokenHash === tokenHash) {
      const fulfillmentItems =
        token.product.activationMode === ActivationMode.SELF_SERVICE
          ? token.claimTransaction.slots.map((cs) =>
              buildFulfillmentItem(
                cs.inventorySlot.slotCode,
                cs.inventorySlot.fulfillmentPayloadEncrypted
              )
            )
          : [];

      return {
        status: "ALREADY_CLAIMED_AUTHORIZED",
        product: productInfo,
        slotCount: token.slotCount,
        claimDetails: {
          claimId: token.claimTransaction.id,
          claimReference: token.claimTransaction.claimReference,
          status: token.claimTransaction.status,
          claimedAt: token.claimTransaction.claimedAt.toISOString(),
          warrantyExpiresAt: token.claimTransaction.warrantyExpiresAt?.toISOString() ?? null,
          activationStatus: token.claimTransaction.activationRequest?.status ?? null,
          activationProof: token.claimTransaction.activationRequest?.activationProof ?? null,
          fulfillmentItems,
        },
      };
    }

    return {
      status: "ALREADY_CLAIMED",
      product: productInfo,
      slotCount: token.slotCount,
    };
  }

  if (token.status === ClaimTokenStatus.EXPIRED || token.expiresAt <= new Date()) {
    return { status: "EXPIRED", product: productInfo, expiresAt: token.expiresAt.toISOString() };
  }

  return {
    status: "READY_TO_CLAIM",
    product: productInfo,
    slotCount: token.slotCount,
    expiresAt: token.expiresAt.toISOString(),
  };
}

/**
 * Intentional POST-only atomic claim redemption.
 * Uses PostgreSQL row-level locking (SELECT ... FOR UPDATE), unique constraints,
 * and idempotency key to prevent race conditions, double claims, and duplicate retries.
 */
export async function redeemClaimToken(input: {
  rawToken: string;
  idempotencyKey: string;
  customerEmail?: string;
  customerNote?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const tokenHash = sha256Hex(input.rawToken.trim());
  const ipHash = input.ipAddress ? sha256Hex(input.ipAddress) : null;
  const now = new Date();

  const txResult = await prisma.$transaction(
    async (tx) => {
      // 1. Idempotency check: if this exact idempotencyKey already succeeded for this token, return the same result
      const existingByKey = await tx.claimTransaction.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: {
          claimToken: { include: { product: true } },
          activationRequest: true,
          slots: { include: { inventorySlot: true } },
        },
      });

      if (existingByKey) {
        if (existingByKey.claimToken.tokenHash !== tokenHash) {
          throw new AppError("IDEMPOTENCY_CONFLICT", "Idempotency key tidak cocok dengan token ini.", 409);
        }
        return { transaction: existingByKey, isIdempotentReplay: true };
      }

      // 2. Lock the ClaimToken row exclusively (FOR UPDATE) to prevent concurrent double-claims
      const lockedTokens = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          expiresAt: Date;
          productId: string;
          slotCount: number;
          tokenPrefix: string;
        }>
      >`
        SELECT "id", "status"::text, "expiresAt", "productId", "slotCount", "tokenPrefix"
        FROM "ClaimToken"
        WHERE "tokenHash" = ${tokenHash}
        FOR UPDATE
      `;

      const lockedToken = lockedTokens[0];
      if (!lockedToken) {
        throw new AppError("INVALID_TOKEN", "Token klaim tidak ditemukan atau tidak valid.", 404);
      }

      if (lockedToken.status === ClaimTokenStatus.CLAIMED) {
        throw new AppError("TOKEN_ALREADY_CLAIMED", "Token klaim ini sudah pernah digunakan.", 409);
      }
      if (lockedToken.status === ClaimTokenStatus.REVOKED) {
        throw new AppError("TOKEN_REVOKED", "Token klaim ini telah dibatalkan oleh administrator.", 410);
      }
      if (lockedToken.status === ClaimTokenStatus.EXPIRED || lockedToken.expiresAt <= now) {
        throw new AppError("TOKEN_EXPIRED", "Token klaim ini sudah kedaluwarsa.", 410);
      }

      const product = await tx.product.findUniqueOrThrow({ where: { id: lockedToken.productId } });
      if (product.activationMode === ActivationMode.ADMIN_ASSISTED && !input.customerEmail?.trim()) {
        throw new AppError(
          "CUSTOMER_EMAIL_REQUIRED",
          "Email tujuan aktivasi ChatGPT wajib diisi untuk produk ini.",
          400
        );
      }

      // 3. Lock active reservations & their inventory slots
      const reservations = await tx.stockReservation.findMany({
        where: {
          claimTokenId: lockedToken.id,
          status: StockReservationStatus.ACTIVE,
        },
        include: { inventorySlot: true },
      });

      if (reservations.length < lockedToken.slotCount) {
        throw new AppError(
          "RESERVATION_INVALID",
          "Reservasi stok untuk token ini tidak lengkap atau sudah dilepaskan.",
          409
        );
      }

      const slotIds = reservations.map((r) => r.inventorySlotId);
      const lockedSlots = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text
        FROM "InventorySlot"
        WHERE "id" = ANY(${slotIds}::uuid[])
        FOR UPDATE
      `;

      if (
        lockedSlots.length !== slotIds.length ||
        lockedSlots.some((s) => s.status !== InventorySlotStatus.RESERVED)
      ) {
        throw new AppError(
          "SLOT_STATE_CONFLICT",
          "Status slot inventaris tidak valid untuk diklaim. Transaksi dibatalkan.",
          409
        );
      }

      // 4. Transition token, reservations, and slots atomically
      await tx.claimToken.update({
        where: { id: lockedToken.id },
        data: { status: ClaimTokenStatus.CLAIMED, claimedAt: now },
      });

      await tx.stockReservation.updateMany({
        where: { claimTokenId: lockedToken.id, status: StockReservationStatus.ACTIVE },
        data: { status: StockReservationStatus.CONSUMED },
      });

      await tx.inventorySlot.updateMany({
        where: { id: { in: slotIds } },
        data: { status: InventorySlotStatus.CLAIMED, claimedAt: now },
      });

      const claimStatus =
        product.activationMode === ActivationMode.ADMIN_ASSISTED
          ? ClaimTransactionStatus.PENDING_ACTIVATION
          : ClaimTransactionStatus.COMPLETED;

      const warrantyExpiresAt =
        product.warrantyDays > 0
          ? new Date(now.getTime() + product.warrantyDays * 86400 * 1000)
          : null;

      const claimTx = await tx.claimTransaction.create({
        data: {
          claimReference: generateClaimReference(),
          claimTokenId: lockedToken.id,
          idempotencyKey: input.idempotencyKey,
          status: claimStatus,
          customerEmail: input.customerEmail?.trim() || null,
          customerNote: input.customerNote?.trim() || "",
          customerIpHash: ipHash,
          userAgent: input.userAgent?.slice(0, 380) ?? null,
          claimedAt: now,
          warrantyExpiresAt,
          slots: {
            create: slotIds.map((slotId) => ({ inventorySlotId: slotId })),
          },
          ...(product.activationMode === ActivationMode.ADMIN_ASSISTED
            ? {
                activationRequest: {
                  create: {
                    status: ActivationRequestStatus.PENDING_ACTIVATION,
                    customerEmail: input.customerEmail?.trim() || null,
                  },
                },
              }
            : {}),
        },
        include: {
          claimToken: { include: { product: true } },
          activationRequest: true,
          slots: { include: { inventorySlot: true } },
        },
      });

      await recordAuditLog(
        {
          actorType: AuditActorType.CUSTOMER,
          actorLabel: input.customerEmail?.trim() || "customer",
          action: "CUSTOMER_CLAIM_REDEEMED",
          entityType: "ClaimTransaction",
          entityId: claimTx.id,
          ipAddress: ipHash,
          metadata: {
            claimReference: claimTx.claimReference,
            productCode: product.code,
            slotCount: slotIds.length,
            status: claimTx.status,
          },
        },
        tx
      );

      // Enqueue Telegram notification inside the DB transaction (outbox pattern).
      // Telegram network outage will NEVER roll back this claim.
      await enqueueNotification(
        {
          dedupeKey: `claim-succeeded-${claimTx.id}`,
          eventType:
            claimStatus === ClaimTransactionStatus.PENDING_ACTIVATION
              ? "ACTIVATION_REQUIRED"
              : "CLAIM_SUCCEEDED",
          title:
            claimStatus === ClaimTransactionStatus.PENDING_ACTIVATION
              ? "Klaim Baru Memerlukan Aktivasi Admin"
              : "Klaim Pelanggan Berhasil",
          body: `Ref Klaim: ${claimTx.claimReference}\nProduk: ${product.name}\nSlot: ${slotIds.length}\nStatus: ${claimStatus}${
            claimTx.customerEmail ? `\nEmail Aktivasi: ${claimTx.customerEmail}` : ""
          }`,
        },
        tx
      );

      return { transaction: claimTx, isIdempotentReplay: false };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 10000,
    }
  );

  const claimTx = txResult.transaction;
  const product = claimTx.claimToken.product;
  const receiptCookie = signClaimReceipt(claimTx.id, tokenHash);

  const fulfillmentItems =
    product.activationMode === ActivationMode.SELF_SERVICE
      ? claimTx.slots.map((cs) =>
          buildFulfillmentItem(
            cs.inventorySlot.slotCode,
            cs.inventorySlot.fulfillmentPayloadEncrypted
          )
        )
      : [];

  return {
    receiptCookie,
    isIdempotentReplay: txResult.isIdempotentReplay,
    claim: {
      claimId: claimTx.id,
      claimReference: claimTx.claimReference,
      status: claimTx.status,
      claimedAt: claimTx.claimedAt.toISOString(),
      warrantyExpiresAt: claimTx.warrantyExpiresAt?.toISOString() ?? null,
      activationMode: product.activationMode,
      activationStatus: claimTx.activationRequest?.status ?? null,
      activationInstructions: product.activationInstructions,
      productName: product.name,
      fulfillmentItems,
    },
  };
}

/**
 * Admin marks a PENDING_ACTIVATION claim as COMPLETED or FAILED with official activation proof.
 */
export async function completeActivationRequest(
  claimTransactionId: string,
  input: {
    status: "COMPLETED" | "FAILED";
    activationProof: string;
    externalReference?: string;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const activation = await tx.activationRequest.findUnique({
      where: { claimTransactionId },
      include: { claimTransaction: true },
    });

    if (!activation) {
      throw new AppError("ACTIVATION_NOT_FOUND", "Permintaan aktivasi tidak ditemukan.", 404);
    }

    const updatedActivation = await tx.activationRequest.update({
      where: { id: activation.id },
      data: {
        status: input.status as ActivationRequestStatus,
        activationProof: input.activationProof,
        externalReference: input.externalReference || null,
        handledByAdminId: actor.id,
        completedAt: now,
      },
    });

    const nextClaimStatus =
      input.status === "COMPLETED"
        ? ClaimTransactionStatus.COMPLETED
        : ClaimTransactionStatus.FAILED;

    await tx.claimTransaction.update({
      where: { id: claimTransactionId },
      data: { status: nextClaimStatus },
    });

    await recordAuditLog(
      {
        actorType: actor.type ?? AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: `ACTIVATION_${input.status}`,
        entityType: "ActivationRequest",
        entityId: activation.id,
        metadata: {
          claimReference: activation.claimTransaction.claimReference,
          externalReference: input.externalReference,
        },
      },
      tx
    );

    return updatedActivation;
  });
}

export async function listClaimTransactions(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where: Prisma.ClaimTransactionWhereInput = {};
  if (params.status) where.status = params.status as ClaimTransactionStatus;
  if (params.search) {
    where.OR = [
      { claimReference: { contains: params.search, mode: "insensitive" } },
      { customerEmail: { contains: params.search, mode: "insensitive" } },
      {
        claimToken: {
          verifiedPaymentRef: { contains: params.search, mode: "insensitive" },
        },
      },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.claimTransaction.findMany({
      where,
      include: {
        claimToken: {
          select: {
            tokenPrefix: true,
            verifiedPaymentRef: true,
            customerReference: true,
            slotCount: true,
            product: { select: { id: true, code: true, name: true, activationMode: true } },
          },
        },
        activationRequest: true,
        slots: {
          select: {
            inventorySlot: { select: { id: true, slotCode: true, status: true } },
          },
        },
      },
      orderBy: { claimedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.claimTransaction.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
