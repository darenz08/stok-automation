import { NextRequest, NextResponse } from "next/server";
import { listReservations, sweepExpiredTokensAndReservations } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "reservations:read");
    const sp = request.nextUrl.searchParams;
    const data = await listReservations({
      page: Number(sp.get("page") ?? 1),
      pageSize: Number(sp.get("pageSize") ?? 20),
      status: sp.get("status") || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin(request, "reservations:release", true);
    const swept = await sweepExpiredTokensAndReservations();
    return NextResponse.json(swept);
  } catch (err) {
    return handleApiError(err);
  }
}
