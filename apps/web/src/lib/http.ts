import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getEnv, Permission, logger } from "@home-digital/config";
import {
  validateAdminSession,
  assertAdminPermission,
  AuthenticatedAdmin,
  isAppError,
} from "@home-digital/core";
import { timingSafeEqualStr } from "@home-digital/security";
import { ZodError } from "zod";

export const ADMIN_SESSION_COOKIE = "hd_admin_session";
export const CLAIM_RECEIPT_COOKIE = "hd_claim_receipt";

export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip") || "127.0.0.1";
}

export async function getSessionCookieValue(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(ADMIN_SESSION_COOKIE)?.value;
}

export async function requireAdmin(
  request: NextRequest,
  requiredPermission?: Permission,
  verifyCsrf = false
): Promise<AuthenticatedAdmin> {
  const rawToken = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const admin = await validateAdminSession(rawToken);
  if (!admin) {
    throw new AuthRedirectError("UNAUTHORIZED", "Sesi administrator tidak valid atau sudah berakhir.", 401);
  }

  if (verifyCsrf && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const headerToken = request.headers.get("x-csrf-token") || "";
    if (!headerToken || !timingSafeEqualStr(headerToken, admin.csrfToken)) {
      throw new AuthRedirectError("CSRF_INVALID", "CSRF token tidak valid.", 403);
    }
  }

  if (requiredPermission) {
    assertAdminPermission(admin, requiredPermission);
  }

  return admin;
}

class AuthRedirectError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
  }
}

export function setAdminSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date
): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    secure: getEnv().COOKIE_SECURE,
    sameSite: "strict",
    path: "/",
    expires: expiresAt,
  });
}

export function clearAdminSessionCookie(response: NextResponse): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: getEnv().COOKIE_SECURE,
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
}

export function setClaimReceiptCookie(response: NextResponse, signedReceipt: string): void {
  response.cookies.set(CLAIM_RECEIPT_COOKIE, signedReceipt, {
    httpOnly: true,
    secure: getEnv().COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    maxAge: 86400 * 7,
  });
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthRedirectError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status: err.statusCode }
    );
  }
  if (isAppError(err)) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.statusCode }
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
          issues: err.issues,
        },
      },
      { status: 400 }
    );
  }
  logger.error("Unhandled API error", {
    error: err instanceof Error ? err.message : String(err),
  });
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Terjadi kesalahan internal server." } },
    { status: 500 }
  );
}
