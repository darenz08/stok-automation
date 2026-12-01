import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const globalForPrisma = globalThis as unknown as {
  __hdPrisma?: PrismaClient;
  __hdPgPool?: pg.Pool;
};

function createPrismaClient(): PrismaClient {
  const connectionString =
    process.env.DATABASE_URL ??
    "postgresql://hd_claim_user:hd_claim_dev_password_2026@localhost:5439/home_digital_claim?schema=public";

  const pool =
    globalForPrisma.__hdPgPool ??
    new pg.Pool({
      connectionString,
      max: 15,
    });

  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.__hdPgPool = pool;
  }

  const adapter = new PrismaPg(pool);
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export const prisma: PrismaClient = globalForPrisma.__hdPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__hdPrisma = prisma;
}

export * from "@prisma/client";
