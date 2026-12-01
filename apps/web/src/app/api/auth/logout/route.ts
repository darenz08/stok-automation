import { NextRequest, NextResponse } from "next/server";
import { logoutAdminSession } from "@home-digital/core";
import {
  ADMIN_SESSION_COOKIE,
  clearAdminSessionCookie,
  handleApiError,
} from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const rawToken = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
    await logoutAdminSession(rawToken);
    const response = NextResponse.json({ ok: true });
    clearAdminSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
