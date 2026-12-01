import { prisma } from "@home-digital/database";
import { AppError } from "./errors.js";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
}

/**
 * PostgreSQL-backed rate limiter (no Redis required).
 * Uses atomic upsert/reset per window key.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + windowSeconds * 1000);

  const entry = await prisma.$transaction(async (tx) => {
    const existing = await tx.rateLimitEntry.findUnique({ where: { key } });
    if (!existing || existing.expiresAt <= now) {
      return tx.rateLimitEntry.upsert({
        where: { key },
        create: { key, count: 1, windowStart: now, expiresAt },
        update: { count: 1, windowStart: now, expiresAt },
      });
    }
    return tx.rateLimitEntry.update({
      where: { key },
      data: { count: { increment: 1 } },
    });
  });

  const remaining = Math.max(0, limit - entry.count);
  return {
    allowed: entry.count <= limit,
    remaining,
    resetAt: entry.expiresAt,
  };
}

export async function assertRateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<void> {
  const result = await checkRateLimit(key, limit, windowSeconds);
  if (!result.allowed) {
    throw new AppError(
      "RATE_LIMIT_EXCEEDED",
      "Terlalu banyak permintaan. Silakan coba lagi beberapa saat lagi.",
      429,
      { resetAt: result.resetAt.toISOString() }
    );
  }
}

export async function cleanupExpiredRateLimits(): Promise<number> {
  const res = await prisma.rateLimitEntry.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  return res.count;
}
