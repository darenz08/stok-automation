import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleApiError } from "@/lib/http";

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdmin(request);
    return NextResponse.json({ admin });
  } catch (err) {
    return handleApiError(err);
  }
}
