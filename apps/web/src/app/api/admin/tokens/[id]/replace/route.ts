import { NextRequest, NextResponse } from "next/server";
import { replaceLostTokenSchema } from "@home-digital/validation";
import { replaceLostClaimToken } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "tokens:write", true);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = replaceLostTokenSchema.parse(body);
    const replacement = await replaceLostClaimToken(id, parsed.reason, parsed.ttlHours, {
      id: admin.id,
      label: admin.email,
    });
    return NextResponse.json({ token: replacement }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
