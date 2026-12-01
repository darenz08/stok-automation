import { NextRequest, NextResponse } from "next/server";
import { prisma, AuditActorType } from "@home-digital/database";
import { telegramAdminSchema } from "@home-digital/validation";
import { recordAuditLog } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAdmin(request, "admins:write", true);
    const body = await request.json();
    const parsed = telegramAdminSchema.parse(body);
    const tgId = BigInt(parsed.telegramUserId);

    const record = await prisma.telegramAdmin.upsert({
      where: { telegramUserId: tgId },
      create: {
        telegramUserId: tgId,
        adminUserId: parsed.adminUserId,
        displayLabel: parsed.displayLabel,
        isActive: parsed.isActive,
      },
      update: {
        adminUserId: parsed.adminUserId,
        displayLabel: parsed.displayLabel,
        isActive: parsed.isActive,
      },
    });

    await recordAuditLog({
      actorType: AuditActorType.ADMIN_WEB,
      actorId: actor.id,
      actorLabel: actor.email,
      action: "TELEGRAM_ADMIN_WHITELISTED",
      entityType: "TelegramAdmin",
      entityId: record.id,
      metadata: { telegramUserId: parsed.telegramUserId, displayLabel: parsed.displayLabel },
    });

    return NextResponse.json(
      { item: { ...record, telegramUserId: record.telegramUserId.toString() } },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
