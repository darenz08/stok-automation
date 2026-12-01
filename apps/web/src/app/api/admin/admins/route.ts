import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@home-digital/database";
import { getEnv } from "@home-digital/config";
import { createAdminSchema } from "@home-digital/validation";
import { createAdminUser, revokeAllSessionsForAdmin } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "admins:read");
    const [admins, roles, telegramAdmins] = await Promise.all([
      prisma.adminUser.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          isActive: true,
          totpEnabled: true,
          lastLoginAt: true,
          createdAt: true,
          role: { select: { code: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.adminRole.findMany({ orderBy: { code: "asc" } }),
      getEnv().TELEGRAM_BOT_ENABLED ? prisma.telegramAdmin.findMany({
        include: { adminUser: { select: { email: true, name: true } } },
        orderBy: { createdAt: "desc" },
      }) : [],
    ]);

    return NextResponse.json({
      admins,
      roles,
      telegramAdmins: telegramAdmins.map((t) => ({
        ...t,
        telegramUserId: t.telegramUserId.toString(),
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireAdmin(request, "admins:write", true);
    const body = await request.json();
    if (body?.action === "REVOKE_SESSIONS" && typeof body.adminUserId === "string") {
      const count = await revokeAllSessionsForAdmin(body.adminUserId, actor);
      return NextResponse.json({ revokedCount: count });
    }
    const parsed = createAdminSchema.parse(body);
    const created = await createAdminUser(parsed, actor);
    return NextResponse.json({ admin: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
