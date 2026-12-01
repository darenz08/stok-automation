import { NextRequest, NextResponse } from "next/server";
import { listNotifications } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "notifications:read");
    const sp = request.nextUrl.searchParams;
    const data = await listNotifications({
      page: Number(sp.get("page") ?? 1),
      pageSize: Number(sp.get("pageSize") ?? 25),
      status: sp.get("status") || undefined,
      eventType: sp.get("eventType") || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
