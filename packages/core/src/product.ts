import { prisma, ActivationMode, AuditActorType, InventorySlotStatus } from "@home-digital/database";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";

export async function listProducts(includeInactive = true) {
  const products = await prisma.product.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { batches: true, slots: true, tokens: true } } },
  });

  const counts = await prisma.inventorySlot.groupBy({
    by: ["productId", "status"],
    _count: { _all: true },
  });

  const countMap = new Map<string, Record<string, number>>();
  for (const row of counts) {
    const entry = countMap.get(row.productId) ?? {};
    entry[row.status] = row._count._all;
    countMap.set(row.productId, entry);
  }

  return products.map(({ _count, ...p }) => {
    const stats = countMap.get(p.id) ?? {};
    return {
      ...p,
      canDelete: _count.batches === 0 && _count.slots === 0 && _count.tokens === 0,
      stockStats: {
        available: stats[InventorySlotStatus.AVAILABLE] ?? 0,
        reserved: stats[InventorySlotStatus.RESERVED] ?? 0,
        claimed: stats[InventorySlotStatus.CLAIMED] ?? 0,
        expired: stats[InventorySlotStatus.EXPIRED] ?? 0,
        disabled: stats[InventorySlotStatus.DISABLED] ?? 0,
        replaced: stats[InventorySlotStatus.REPLACED] ?? 0,
      },
    };
  });
}

export async function deleteUnusedProduct(productId: string, actor: { id: string; label: string }) {
  return prisma.$transaction(async (tx) => {
    // Hold the parent lock while checking relations to serialize with new foreign-key references.
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId}::uuid FOR UPDATE`;
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { code: true, name: true, _count: { select: { batches: true, slots: true, tokens: true } } },
    });
    if (!product) throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
    if (product._count.batches || product._count.slots || product._count.tokens) {
      throw new AppError("PRODUCT_IN_USE", "Produk ini punya batch, stok, token, atau riwayat klaim. Gunakan Arsipkan.", 409);
    }
    await tx.product.delete({ where: { id: productId } });
    await recordAuditLog({
      actorType: AuditActorType.ADMIN_WEB,
      actorId: actor.id,
      actorLabel: actor.label,
      action: "PRODUCT_DELETED",
      entityType: "Product",
      entityId: productId,
      metadata: { code: product.code, name: product.name },
    }, tx);
  });
}

export async function createProduct(
  input: {
    code: string;
    name: string;
    description?: string;
    activationMode: "SELF_SERVICE" | "ADMIN_ASSISTED";
    activationInstructions: string;
    warrantyDays: number;
    maxSlotsPerToken: number;
    lowStockThreshold: number;
    isActive: boolean;
  },
  actor: { id: string; label: string; type?: AuditActorType }
) {
  const existing = await prisma.product.findUnique({ where: { code: input.code } });
  if (existing) {
    throw new AppError("DUPLICATE_PRODUCT_CODE", "Kode produk sudah digunakan.", 409);
  }

  const product = await prisma.product.create({
    data: {
      code: input.code,
      name: input.name,
      description: input.description ?? "",
      activationMode: input.activationMode as ActivationMode,
      activationInstructions: input.activationInstructions,
      warrantyDays: input.warrantyDays,
      maxSlotsPerToken: input.maxSlotsPerToken,
      lowStockThreshold: input.lowStockThreshold,
      isActive: input.isActive,
    },
  });

  await recordAuditLog({
    actorType: actor.type ?? AuditActorType.ADMIN_WEB,
    actorId: actor.id,
    actorLabel: actor.label,
    action: "PRODUCT_CREATED",
    entityType: "Product",
    entityId: product.id,
    metadata: { code: product.code, activationMode: product.activationMode },
  });

  return product;
}

export async function updateProduct(
  productId: string,
  input: Partial<{
    name: string;
    description: string;
    activationMode: "SELF_SERVICE" | "ADMIN_ASSISTED";
    activationInstructions: string;
    warrantyDays: number;
    maxSlotsPerToken: number;
    lowStockThreshold: number;
    isActive: boolean;
  }>,
  actor: { id: string; label: string }
) {
  const existing = await prisma.product.findUnique({ where: { id: productId } });
  if (!existing) {
    throw new AppError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  }

  const updated = await prisma.product.update({
    where: { id: productId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.activationMode !== undefined
        ? { activationMode: input.activationMode as ActivationMode }
        : {}),
      ...(input.activationInstructions !== undefined
        ? { activationInstructions: input.activationInstructions }
        : {}),
      ...(input.warrantyDays !== undefined ? { warrantyDays: input.warrantyDays } : {}),
      ...(input.maxSlotsPerToken !== undefined
        ? { maxSlotsPerToken: input.maxSlotsPerToken }
        : {}),
      ...(input.lowStockThreshold !== undefined
        ? { lowStockThreshold: input.lowStockThreshold }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });

  await recordAuditLog({
    actorType: AuditActorType.ADMIN_WEB,
    actorId: actor.id,
    actorLabel: actor.label,
    action: "PRODUCT_UPDATED",
    entityType: "Product",
    entityId: updated.id,
    metadata: { code: updated.code },
  });

  return updated;
}
