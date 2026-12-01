import { prisma, NotificationStatus, Prisma } from "@home-digital/database";
import { getEnv, logger } from "@home-digital/config";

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
  targetChatId?: string | null;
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
  if (!getEnv().TELEGRAM_BOT_ENABLED) return;
  const client = tx ?? prisma;
  const targetChatId = input.targetChatId || getEnv().TELEGRAM_ALERT_CHAT_ID || null;

  try {
    await client.notificationOutbox.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: {
        dedupeKey: input.dedupeKey,
        eventType: input.eventType,
        channel: "TELEGRAM",
        targetChatId,
        title: input.title,
        body: input.body,
        status: NotificationStatus.PENDING,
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

export type TelegramSenderFn = (chatId: string, text: string) => Promise<void>;

/**
 * Processes pending notifications from the transactional outbox with exponential backoff.
 * Telegram outages NEVER affect already-committed claims or stock operations.
 */
export async function dispatchPendingNotifications(
  sender: TelegramSenderFn,
  batchSize = 20
): Promise<{ sent: number; failed: number; skipped: number }> {
  if (!getEnv().TELEGRAM_BOT_ENABLED) return { sent: 0, failed: 0, skipped: 0 };
  const now = new Date();
  const pending = await prisma.notificationOutbox.findMany({
    where: {
      status: { in: [NotificationStatus.PENDING, NotificationStatus.FAILED] },
      targetChatId: { not: null },
      attempts: { lt: 5 },
      nextAttemptAt: { lte: now },
    },
    orderBy: { createdAt: "asc" },
    take: batchSize,
  });

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const item of pending) {
    if (!item.targetChatId) {
      skipped++;
      continue;
    }

    const claimed = await prisma.notificationOutbox.updateMany({
      where: { id: item.id, status: item.status },
      data: { status: NotificationStatus.PROCESSING },
    });
    if (claimed.count === 0) continue;

    try {
      const formattedText = `🔔 *${escapeMarkdown(item.title)}*\n\n${escapeMarkdown(item.body)}`;
      await sender(item.targetChatId, formattedText);
      await prisma.notificationOutbox.update({
        where: { id: item.id },
        data: {
          status: NotificationStatus.SENT,
          sentAt: new Date(),
          attempts: { increment: 1 },
          lastError: null,
        },
      });
      sent++;
    } catch (err) {
      const nextAttempts = item.attempts + 1;
      const backoffSeconds = Math.min(3600, Math.pow(2, nextAttempts) * 15);
      const nextAttemptAt = new Date(Date.now() + backoffSeconds * 1000);
      await prisma.notificationOutbox.update({
        where: { id: item.id },
        data: {
          status: NotificationStatus.FAILED,
          attempts: nextAttempts,
          nextAttemptAt,
          lastError: err instanceof Error ? err.message.slice(0, 500) : "Unknown Telegram error",
        },
      });
      failed++;
    }
  }

  return { sent, failed, skipped };
}

function escapeMarkdown(text: string): string {
  return text.replace(/([_*[\]()~`>#+=|{}.!-])/g, "\\$1");
}

export async function listNotifications(params: {
  page?: number;
  pageSize?: number;
  status?: string;
  eventType?: string;
}) {
  const page = params.page ?? 1;
  const pageSize = params.pageSize ?? 20;
  const where: Prisma.NotificationOutboxWhereInput = {};
  if (params.status) where.status = params.status as NotificationStatus;
  if (params.eventType) where.eventType = params.eventType;

  const [items, total] = await Promise.all([
    prisma.notificationOutbox.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.notificationOutbox.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
