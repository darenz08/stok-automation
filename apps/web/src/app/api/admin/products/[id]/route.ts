import { NextRequest, NextResponse } from "next/server";
import { productSchema } from "@home-digital/validation";
import { deleteUnusedProduct, updateProduct } from "@home-digital/core";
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
    // Defaults used when creating a product must not overwrite omitted fields on PATCH.
    const changes = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(body, key)));
    const updated = await updateProduct(id, changes, { id: admin.id, label: admin.email });
    return NextResponse.json({ item: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "products:write", true);
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: { message: "ID produk tidak valid." } }, { status: 400 });
    }
    await deleteUnusedProduct(id, { id: admin.id, label: admin.email });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
