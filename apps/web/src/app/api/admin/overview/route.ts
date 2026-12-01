import { NextRequest, NextResponse } from "next/server";
import { getDashboardOverview } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "dashboard:read");
    const data = await getDashboardOverview();
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
