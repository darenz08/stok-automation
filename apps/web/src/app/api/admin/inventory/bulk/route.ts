import { NextRequest, NextResponse } from "next/server";
import { bulkInventoryActionSchema } from "@home-digital/validation";
import { bulkUpdateInventorySlots } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "inventory:write", true);
    const body = await request.json();
    const parsed = bulkInventoryActionSchema.parse(body);
    const result = await bulkUpdateInventorySlots(parsed, { id: admin.id, label: admin.email });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
