import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  __hdPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.__hdPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__hdPrisma = prisma;
}

export * from "@prisma/client";
