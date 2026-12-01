import { NextRequest, NextResponse } from "next/server";
import { productSchema } from "@home-digital/validation";
import { listProducts, createProduct } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "products:read");
    const products = await listProducts(true);
    return NextResponse.json({ items: products });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "products:write", true);
    const body = await request.json();
    const parsed = productSchema.parse(body);
    const product = await createProduct(parsed, { id: admin.id, label: admin.email });
    return NextResponse.json({ item: product }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
