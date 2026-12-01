import { NextRequest, NextResponse } from "next/server";
import { assertRateLimit, lookupClaimToken } from "@home-digital/core";
import { CLAIM_RECEIPT_COOKIE, getClientIp, handleApiError } from "@/lib/http";

/**
 * STRICTLY READ-ONLY lookup endpoint.
 * Never alters stock, reservation, or token state (safe for refreshes & link previews).
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    await assertRateLimit(`claim-lookup:${ip}`, 40, 60);

    const body = (await request.json()) as { token?: string };
    const rawToken = typeof body?.token === "string" ? body.token : "";
    const receiptCookie = request.cookies.get(CLAIM_RECEIPT_COOKIE)?.value;

    const result = await lookupClaimToken(rawToken, receiptCookie);
    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
