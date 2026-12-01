import { prisma, NotificationStatus, Prisma } from "@home-digital/database";
import { logger } from "@home-digital/config";

export type NotificationEventType =
  | "TOKEN_CREATED"
  | "CLAIM_SUCCEEDED"
  | "ACTIVATION_REQUIRED"
  | "LOW_STOCK"
  | "INVENTORY_EXPIRING"
  | "RESERVATION_RELEASED"
  | "REPLACEMENT_ISSUED"
  | "BACKUP_FAILED"
  | "SYSTEM_ERROR"
  | "SUSPICIOUS_ADMIN_ACTIVITY";

export interface EnqueueNotificationInput {
  dedupeKey: string;
  eventType: NotificationEventType;
  title: string;
  body: string;
}

/**
 * Writes a notification into the PostgreSQL transactional outbox.
 * Uses dedupeKey to prevent duplicate alerts.
 * Never throws on duplicate key so callers remain safe.
 */
export async function enqueueNotification(
  input: EnqueueNotificationInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;

  try {
    await client.notificationOutbox.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: {
        dedupeKey: input.dedupeKey,
        eventType: input.eventType,
        channel: "WEB",
        title: input.title,
        body: input.body,
        status: NotificationStatus.SENT,
        sentAt: new Date(),
      },
      update: {},
    });
  } catch (err) {
    logger.warn("Failed to enqueue notification outbox entry", {
      eventType: input.eventType,
      dedupeKey: input.dedupeKey,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function listNotifications(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  eventType?: string;
}) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where: Prisma.NotificationOutboxWhereInput = { channel: "WEB" };
  if (params.status) where.status = params.status as NotificationStatus;
  if (params.eventType) where.eventType = params.eventType;

  const [items, total] = await Promise.all([
    prisma.notificationOutbox.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: { id: true, eventType: true, title: true, body: true, status: true, createdAt: true },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.notificationOutbox.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
