import { NextRequest, NextResponse } from "next/server";
import { productSchema } from "@home-digital/validation";
import { updateProduct } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "products:write", true);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = productSchema.partial().parse(body);
    const updated = await updateProduct(id, parsed, { id: admin.id, label: admin.email });
    return NextResponse.json({ item: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
