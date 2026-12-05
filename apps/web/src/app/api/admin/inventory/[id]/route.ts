import { NextRequest, NextResponse } from "next/server";
import { deleteUnusedInventorySlot } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "inventory:write", true);
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: { message: "ID stok tidak valid." } }, { status: 400 });
    }
    await deleteUnusedInventorySlot(id, { id: admin.id, label: admin.email });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
