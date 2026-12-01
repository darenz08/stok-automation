import { NextRequest, NextResponse } from "next/server";
import { listAuditLogs } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "audit:read");
    const sp = request.nextUrl.searchParams;
    const data = await listAuditLogs({
      page: Number(sp.get("page") ?? 1),
      pageSize: Number(sp.get("pageSize") ?? 25),
      action: sp.get("action") || undefined,
      search: sp.get("search") || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
