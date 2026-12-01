import { NextRequest, NextResponse } from "next/server";
import { revokeTokenSchema } from "@home-digital/validation";
import { revokeClaimToken } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "tokens:revoke", true);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = revokeTokenSchema.parse(body);
    const result = await revokeClaimToken(id, parsed.reason, { id: admin.id, label: admin.email });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
