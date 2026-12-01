import { NextRequest, NextResponse } from "next/server";
import { paginationQuerySchema } from "@home-digital/validation";
import { listClaimTransactions } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "claims:read");
    const sp = request.nextUrl.searchParams;
    const parsed = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      pageSize: sp.get("pageSize") ?? 20,
      search: sp.get("search") ?? "",
      status: sp.get("status") ?? "",
    });
    const data = await listClaimTransactions(parsed);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
