import { NextRequest, NextResponse } from "next/server";
import {
  generateTokenSchema,
  generateBulkTokenSchema,
  paginationQuerySchema,
} from "@home-digital/validation";
import {
  generateSingleClaimToken,
  generateBulkClaimTokens,
  listClaimTokens,
} from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "tokens:read");
    const sp = request.nextUrl.searchParams;
    const parsed = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      pageSize: sp.get("pageSize") ?? 20,
      search: sp.get("search") ?? "",
      status: sp.get("status") ?? "",
    });
    const data = await listClaimTokens({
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
    const admin = await requireAdmin(request, "tokens:write", true);
    const body = await request.json();

    if (body?.quantity && Number(body.quantity) > 1) {
      const parsed = generateBulkTokenSchema.parse(body);
      const tokens = await generateBulkClaimTokens(parsed, { id: admin.id, label: admin.email });
      return NextResponse.json({ tokens }, { status: 201 });
    }

    const parsed = generateTokenSchema.parse(body);
    const token = await generateSingleClaimToken(parsed, { id: admin.id, label: admin.email });
    return NextResponse.json({ token, tokens: [token] }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
