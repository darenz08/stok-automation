import { NextRequest, NextResponse } from "next/server";
import { manualInventorySlotSchema, paginationQuerySchema } from "@home-digital/validation";
import { addManualInventorySlots, listInventorySlots } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "inventory:read");
    const sp = request.nextUrl.searchParams;
    const parsed = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      pageSize: sp.get("pageSize") ?? 20,
      search: sp.get("search") ?? "",
      status: sp.get("status") ?? "",
      sortBy: sp.get("sortBy") ?? "createdAt",
      sortOrder: sp.get("sortOrder") ?? "desc",
    });

    const data = await listInventorySlots({
      ...parsed,
      productId: sp.get("productId") || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "inventory:write", true);
    const body = await request.json();
    const parsed = manualInventorySlotSchema.parse(body);
    const res = await addManualInventorySlots(parsed, { id: admin.id, label: admin.email });
    return NextResponse.json(
      { batchId: res.batch.id, createdCount: res.createdSlots.length },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
