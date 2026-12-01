import { prisma, AuditActorType, Prisma } from "@home-digital/database";
import { redactSensitive } from "@home-digital/config";

export interface AuditInput {
  actorType: AuditActorType;
  actorId?: string | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(
  input: AuditInput,
  tx?: Prisma.TransactionClient
): Promise<void> {
  const client = tx ?? prisma;
  await client.auditLog.create({
    data: {
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      actorLabel: input.actorLabel,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      ipAddress: input.ipAddress ?? null,
      metadata: (redactSensitive(input.metadata ?? {}) ?? {}) as Prisma.InputJsonValue,
    },
  });
}
