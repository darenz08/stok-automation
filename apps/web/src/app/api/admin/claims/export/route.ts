import { NextRequest, NextResponse } from "next/server";
import { exportSafeClaimsCsv } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "claims:read");
    const csv = await exportSafeClaimsCsv();
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="home-digital-claims-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
