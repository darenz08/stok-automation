import {
  prisma,
  ClaimTokenStatus,
  ClaimTransactionStatus,
  InventorySlotStatus,
  StockReservationStatus,
  NotificationStatus,
  AuditActorType,
} from "@home-digital/database";
import { getEnv } from "@home-digital/config";
import { sweepExpiredTokensAndReservations } from "./token.js";
import { recordAuditLog } from "./audit.js";

export async function getDashboardOverview() {
  await sweepExpiredTokensAndReservations();

  const [
    slotGroups,
    tokenGroups,
    claimGroups,
    pendingActivations,
    recentAuditLogs,
    recentClaims,
    expiringSoonCount,
  ] = await Promise.all([
    prisma.inventorySlot.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.claimToken.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.claimTransaction.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.activationRequest.count({ where: { status: "PENDING_ACTIVATION" } }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
    prisma.claimTransaction.findMany({
      orderBy: { claimedAt: "desc" },
      take: 8,
      include: {
        claimToken: {
          select: {
            tokenPrefix: true,
            verifiedPaymentRef: true,
            product: { select: { name: true, code: true } },
          },
        },
      },
    }),
    prisma.inventorySlot.count({
      where: {
        status: InventorySlotStatus.AVAILABLE,
        expiresAt: {
          gt: new Date(),
          lte: new Date(Date.now() + getEnv().EXPIRING_SOON_DAYS * 86400 * 1000),
        },
      },
    }),
  ]);

  const slotsByStatus = Object.fromEntries(slotGroups.map((g) => [g.status, g._count._all]));
  const tokensByStatus = Object.fromEntries(tokenGroups.map((g) => [g.status, g._count._all]));
  const claimsByStatus = Object.fromEntries(claimGroups.map((g) => [g.status, g._count._all]));

  return {
    kpis: {
      stockAvailable: slotsByStatus[InventorySlotStatus.AVAILABLE] ?? 0,
      stockReserved: slotsByStatus[InventorySlotStatus.RESERVED] ?? 0,
      stockClaimed: slotsByStatus[InventorySlotStatus.CLAIMED] ?? 0,
      stockExpired: slotsByStatus[InventorySlotStatus.EXPIRED] ?? 0,
      stockDisabled: slotsByStatus[InventorySlotStatus.DISABLED] ?? 0,
      stockReplaced: slotsByStatus[InventorySlotStatus.REPLACED] ?? 0,
      expiringSoonCount,
      tokensActive: tokensByStatus[ClaimTokenStatus.ACTIVE] ?? 0,
      tokensClaimed: tokensByStatus[ClaimTokenStatus.CLAIMED] ?? 0,
      tokensExpired: tokensByStatus[ClaimTokenStatus.EXPIRED] ?? 0,
      tokensRevoked: tokensByStatus[ClaimTokenStatus.REVOKED] ?? 0,
      claimsSucceeded:
        (claimsByStatus[ClaimTransactionStatus.COMPLETED] ?? 0) +
        (claimsByStatus[ClaimTransactionStatus.PENDING_ACTIVATION] ?? 0),
      claimsFailed: claimsByStatus[ClaimTransactionStatus.FAILED] ?? 0,
      pendingActivations,
    },
    recentAuditLogs,
    recentClaims,
  };
}

export async function getSystemHealth() {
  const start = Date.now();
  let dbHealthy = false;
  let dbLatencyMs = 0;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbHealthy = true;
    dbLatencyMs = Date.now() - start;
  } catch {
    dbHealthy = false;
    dbLatencyMs = Date.now() - start;
  }

  const [pendingNotifications, failedNotifications, activeReservations] = dbHealthy
    ? await Promise.all([
        prisma.notificationOutbox.count({ where: { status: NotificationStatus.PENDING } }),
        prisma.notificationOutbox.count({ where: { status: NotificationStatus.FAILED } }),
        prisma.stockReservation.count({ where: { status: StockReservationStatus.ACTIVE } }),
      ])
    : [0, 0, 0];

  return {
    status: dbHealthy ? "HEALTHY" : "DEGRADED",
    timestampUtc: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    database: {
      connected: dbHealthy,
      latencyMs: dbLatencyMs,
    },
    outbox: {
      pendingNotifications,
      failedNotifications,
    },
    activeReservations,
  };
}

export async function listReservations(params: { page?: number; pageSize?: number; status?: string }) {
  await sweepExpiredTokensAndReservations();
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where = params.status ? { status: params.status as StockReservationStatus } : {};

  const [items, total] = await Promise.all([
    prisma.stockReservation.findMany({
      where,
      include: {
        claimToken: {
          select: {
            id: true,
            tokenPrefix: true,
            status: true,
            verifiedPaymentRef: true,
            customerReference: true,
          },
        },
        inventorySlot: {
          select: {
            id: true,
            slotCode: true,
            status: true,
            product: { select: { name: true, code: true } },
          },
        },
      },
      orderBy: { reservedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.stockReservation.count({ where }),
  ]);

  return { items, total, page, pageSize };
}

export async function listAuditLogs(params: {
  page?: number;
  pageSize?: number;
  action?: string;
  search?: string;
}) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 25;
  const where: Record<string, unknown> = {};
  if (params.action) where.action = params.action;
  if (params.search) {
    where.OR = [
      { actorLabel: { contains: params.search, mode: "insensitive" } },
      { action: { contains: params.search, mode: "insensitive" } },
      { entityType: { contains: params.search, mode: "insensitive" } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { items, total, page, pageSize };
}

export async function listSystemSettings() {
  return prisma.systemSetting.findMany({ orderBy: { key: "asc" } });
}

export async function updateSystemSettings(
  settings: Array<{ key: string; value: string; description?: string }>,
  actor: { id: string; label: string }
) {
  await prisma.$transaction(async (tx) => {
    for (const s of settings) {
      await tx.systemSetting.upsert({
        where: { key: s.key },
        create: { key: s.key, value: s.value, description: s.description ?? "" },
        update: { value: s.value, ...(s.description !== undefined ? { description: s.description } : {}) },
      });
    }
    await recordAuditLog(
      {
        actorType: AuditActorType.ADMIN_WEB,
        actorId: actor.id,
        actorLabel: actor.label,
        action: "SYSTEM_SETTINGS_UPDATED",
        entityType: "SystemSetting",
        metadata: { keys: settings.map((s) => s.key) },
      },
      tx
    );
  });
  return listSystemSettings();
}

/**
 * Generates a safe CSV export of claims without exposing any encrypted payloads,
 * token hashes, or internal secrets.
 */
export async function exportSafeClaimsCsv(): Promise<string> {
  const claims = await prisma.claimTransaction.findMany({
    orderBy: { claimedAt: "desc" },
    take: 5000,
    include: {
      claimToken: {
        select: {
          tokenPrefix: true,
          verifiedPaymentRef: true,
          slotCount: true,
          product: { select: { code: true, name: true } },
        },
      },
    },
  });

  const header = [
    "claim_reference",
    "product_code",
    "product_name",
    "slot_count",
    "verified_payment_ref",
    "token_prefix",
    "status",
    "claimed_at_utc",
    "warranty_expires_utc",
    "replacement_count",
  ].join(",");

  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? "");
    if (/[,"\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = claims.map((c) =>
    [
      c.claimReference,
      c.claimToken.product.code,
      c.claimToken.product.name,
      c.claimToken.slotCount,
      c.claimToken.verifiedPaymentRef,
      c.claimToken.tokenPrefix,
      c.status,
      c.claimedAt.toISOString(),
      c.warrantyExpiresAt?.toISOString() ?? "",
      c.replacementCount,
    ]
      .map(escapeCsv)
      .join(",")
  );

  return [header, ...rows].join("\n");
}
