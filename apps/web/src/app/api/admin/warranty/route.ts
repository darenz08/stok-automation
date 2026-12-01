import { NextRequest, NextResponse } from "next/server";
import { createWarrantyReplacementSchema } from "@home-digital/validation";
import { issueWarrantyReplacement, listWarrantyReplacements } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request, "warranty:read");
    const sp = request.nextUrl.searchParams;
    const data = await listWarrantyReplacements({
      page: Number(sp.get("page") ?? 1),
      pageSize: Number(sp.get("pageSize") ?? 20),
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, "warranty:write", true);
    const body = await request.json();
    const parsed = createWarrantyReplacementSchema.parse(body);
    const result = await issueWarrantyReplacement(parsed, {
      id: admin.id,
      label: admin.email,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
