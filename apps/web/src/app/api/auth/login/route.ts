import { NextRequest, NextResponse } from "next/server";
import { adminLoginSchema } from "@home-digital/validation";
import { assertRateLimit, loginAdmin } from "@home-digital/core";
import { getClientIp, handleApiError, setAdminSessionCookie } from "@/lib/http";

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    await assertRateLimit(`admin-login:${ip}`, 15, 300);

    const body = await request.json();
    const parsed = adminLoginSchema.parse(body);

    const result = await loginAdmin({
      identifier: parsed.identifier,
      password: parsed.password,
      totpCode: parsed.totpCode || undefined,
      ipAddress: ip,
      userAgent: request.headers.get("user-agent") || undefined,
    });

    if (result.requiresTotp) {
      return NextResponse.json({ requiresTotp: true }, { status: 200 });
    }

    const response = NextResponse.json({
      requiresTotp: false,
      admin: result.admin,
      csrfToken: result.csrfToken,
    });
    setAdminSessionCookie(response, result.rawSessionToken, result.expiresAt);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
