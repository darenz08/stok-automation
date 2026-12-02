import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { productSchema, simpleProductSchema } from "@home-digital/validation";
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
    const simpleProduct = body && typeof body === "object" && "durationDays" in body
      ? simpleProductSchema.parse(body)
      : null;
    const parsed = productSchema.parse(simpleProduct ? {
      code: `PRD-${randomUUID().toUpperCase()}`,
      name: simpleProduct.name,
      description: `Durasi akses ${simpleProduct.durationDays} hari`,
      activationMode: "SELF_SERVICE",
      activationInstructions: "Ikuti panduan resmi yang ditampilkan setelah klaim.",
      maxSlotsPerToken: 5,
    } : body);
    const product = await createProduct(parsed, { id: admin.id, label: admin.email });
    return NextResponse.json({ item: product }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
