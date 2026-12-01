import { NextRequest, NextResponse } from "next/server";
import { toggle2faSchema } from "@home-digital/validation";
import { beginTotpSetup, confirmTotpEnable } from "@home-digital/core";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, undefined, true);
    const setup = await beginTotpSetup(admin);
    return NextResponse.json(setup);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdmin(request, undefined, true);
    const body = await request.json();
    const parsed = toggle2faSchema.parse(body);
    await confirmTotpEnable(admin, parsed.code);
    return NextResponse.json({ ok: true, totpEnabled: true });
  } catch (err) {
    return handleApiError(err);
  }
}
