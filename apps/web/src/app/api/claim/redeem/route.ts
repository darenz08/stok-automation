import { NextRequest, NextResponse } from "next/server";
import { customerClaimRedeemSchema } from "@home-digital/validation";
import { assertRateLimit, redeemClaimToken } from "@home-digital/core";
import { getClientIp, handleApiError, setClaimReceiptCookie } from "@/lib/http";

/**
 * Intentional POST-only claim redemption endpoint.
 * Protected by rate limiting, idempotency key, DB transaction, and row-level locking.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    await assertRateLimit(`claim-redeem:${ip}`, 15, 60);

    const body = await request.json();
    const parsed = customerClaimRedeemSchema.parse(body);

    const result = await redeemClaimToken({
      rawToken: parsed.token,
      idempotencyKey: parsed.idempotencyKey,
      customerEmail: parsed.customerEmail || undefined,
      customerNote: parsed.customerNote || undefined,
      ipAddress: ip,
      userAgent: request.headers.get("user-agent") || undefined,
    });

    const response = NextResponse.json(
      {
        claim: result.claim,
        isIdempotentReplay: result.isIdempotentReplay,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
          "Referrer-Policy": "no-referrer",
        },
      }
    );

    setClaimReceiptCookie(response, result.receiptCookie);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
