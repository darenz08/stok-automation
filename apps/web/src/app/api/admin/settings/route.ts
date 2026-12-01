import { NextRequest, NextResponse } from "next/server";
import { systemSettingsUpdateSchema } from "@home-digital/validation";
import { listSystemSettings, updateSystemSettings } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "settings:read");
    const items = await listSystemSettings();
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "settings:write", true);
    const body = await request.json();
    const parsed = systemSettingsUpdateSchema.parse(body);
    const items = await updateSystemSettings(parsed.settings, {
      id: admin.id,
      label: admin.email,
    });
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
