import { NextRequest, NextResponse } from "next/server";
import { completeActivationSchema } from "@home-digital/validation";
import { completeActivationRequest } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAdmin(request, "claims:activate", true);
    const { id } = await context.params;
    const body = await request.json();
    const parsed = completeActivationSchema.parse(body);
    const updated = await completeActivationRequest(id, parsed, {
      id: admin.id,
      label: admin.email,
    });
    return NextResponse.json({ activation: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
