import { NextRequest, NextResponse } from "next/server";
import { getSystemHealth } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "health:read");
    const health = await getSystemHealth();
    return NextResponse.json(health);
  } catch (err) {
    return handleApiError(err);
  }
}
