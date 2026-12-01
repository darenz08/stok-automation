import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import { prisma, InventorySlotStatus, ClaimTokenStatus } from "@home-digital/database";
import {
  loginAdmin,
  validateAdminSession,
  logoutAdminSession,
  createProduct,
  addManualInventorySlots,
  previewInventoryImport,
  commitInventoryImport,
  generateSingleClaimToken,
  revokeClaimToken,
  sweepExpiredTokensAndReservations,
  lookupClaimToken,
  redeemClaimToken,
  completeActivationRequest,
  issueWarrantyReplacement,
  dispatchPendingNotifications,
  assertRateLimit,
  assertAdminPermission,
  exportSafeClaimsCsv,
} from "@home-digital/core";
import { claimTelegramUpdateId } from "../../apps/telegram-bot/src/bot.js";

const TEST_RUN_ID = crypto.randomBytes(4).toString("hex").toUpperCase();

describe("HOME DIGITAL — Core Integration & Transaction Safety Suite", () => {
  let adminActor: { id: string; label: string };
  let selfServiceProductId: string;
  let adminAssistedProductId: string;

  beforeAll(async () => {
    const admin = await prisma.adminUser.findFirstOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL || "admin@homedigital.local" },
      include: { role: true },
    });
    adminActor = { id: admin.id, label: admin.email };

    const p1 = await createProduct(
      {
        code: `TEST-SELF-${TEST_RUN_ID}`,
        name: `Test Self-Service ChatGPT Voucher ${TEST_RUN_ID}`,
        description: "Dummy test product",
        activationMode: "SELF_SERVICE",
        activationInstructions: "Salin kode voucher resmi untuk aktivasi mandiri.",
        warrantyDays: 30,
        maxSlotsPerToken: 3,
        lowStockThreshold: 2,
        isActive: true,
      },
      adminActor
    );
    selfServiceProductId = p1.id;

    const p2 = await createProduct(
      {
        code: `TEST-ASSIST-${TEST_RUN_ID}`,
        name: `Test Admin-Assisted ChatGPT Seat ${TEST_RUN_ID}`,
        description: "Dummy test product requiring admin activation",
        activationMode: "ADMIN_ASSISTED",
        activationInstructions: "Masukkan email pribadi Anda. Admin akan mengirim undangan resmi.",
        warrantyDays: 30,
        maxSlotsPerToken: 2,
        lowStockThreshold: 2,
        isActive: true,
      },
      adminActor
    );
    adminAssistedProductId = p2.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("1. Authenticates admin with Argon2id, validates session, enforces RBAC, and revokes session on logout", async () => {
    const login = await loginAdmin({
      email: process.env.SEED_ADMIN_EMAIL || "admin@homedigital.local",
      password: process.env.SEED_ADMIN_PASSWORD || "ChangeMe!StrongAdmin2026",
      ipAddress: "127.0.0.1",
    });
    expect(login.requiresTotp).toBe(false);
    if (login.requiresTotp) return;

    const session = await validateAdminSession(login.rawSessionToken);
    expect(session).not.toBeNull();
    expect(session?.roleCode).toBe("SUPER_ADMIN");

    // RBAC check passes for SUPER_ADMIN and fails for restricted permission array
    expect(() => assertAdminPermission(session!, "inventory:write")).not.toThrow();
    expect(() =>
      assertAdminPermission({ ...session!, permissions: ["dashboard:read"] }, "admins:write")
    ).toThrow(/izin/i);

    await logoutAdminSession(login.rawSessionToken);
    expect(await validateAdminSession(login.rawSessionToken)).toBeNull();
  });

  it("2. Adds manual inventory, previews bulk import with duplicate detection, and commits valid rows", async () => {
    const manual = await addManualInventorySlots(
      {
        productId: selfServiceProductId,
        sourceReference: `PO-MAN-${TEST_RUN_ID}`,
        entitlementCode: `MAN-CODE-${TEST_RUN_ID}`,
        fulfillmentPayload: `https://official.example/redeem/MAN-${TEST_RUN_ID}`,
        slotCount: 2,
      },
      adminActor
    );
    expect(manual.createdSlots).toHaveLength(2);

    // Duplicate manual insert must fail
    await expect(
      addManualInventorySlots(
        {
          productId: selfServiceProductId,
          sourceReference: `PO-MAN-${TEST_RUN_ID}`,
          entitlementCode: `MAN-CODE-${TEST_RUN_ID}`,
          fulfillmentPayload: `https://official.example/redeem/MAN-${TEST_RUN_ID}`,
          slotCount: 2,
        },
        adminActor
      )
    ).rejects.toThrow(/sudah terdaftar/i);

    // Bulk import preview detects in-batch duplicate + prohibited password row
    const csvContent = [
      "entitlementCode,fulfillmentPayload,sourceReference",
      `CSV-A-${TEST_RUN_ID},https://official.example/redeem/A-${TEST_RUN_ID},CSV-SRC`,
      `CSV-A-${TEST_RUN_ID},https://official.example/redeem/A-${TEST_RUN_ID},CSV-SRC`,
      `CSV-BAD-${TEST_RUN_ID},password: leaked123,CSV-SRC`,
      `CSV-B-${TEST_RUN_ID},https://official.example/redeem/B-${TEST_RUN_ID},CSV-SRC`,
    ].join("\n");

    const preview = await previewInventoryImport({
      productId: selfServiceProductId,
      format: "CSV",
      rawContent: csvContent,
    });
    expect(preview.summary.validCount).toBe(2);
    expect(preview.summary.duplicateInBatchCount).toBe(1);
    expect(preview.summary.invalidCount).toBe(2);

    const committed = await commitInventoryImport(
      {
        productId: selfServiceProductId,
        format: "CSV",
        rawContent: csvContent,
      },
      adminActor
    );
    expect(committed.importedCount).toBe(2);
  });

  it("3. Reserves stock atomically on token generation, rejects insufficient stock, and releases on revoke", async () => {
    // Currently selfServiceProductId has 4 AVAILABLE slots
    await expect(
      generateSingleClaimToken(
        {
          productId: selfServiceProductId,
          slotCount: 3,
          ttlHours: 24,
          verifiedPaymentRef: `PAY-OK-${TEST_RUN_ID}`,
        },
        adminActor
      )
    ).resolves.toMatchObject({ slotCount: 3 });

    // Only 1 slot left; requesting 2 must fail with INSUFFICIENT_STOCK
    await expect(
      generateSingleClaimToken(
        {
          productId: selfServiceProductId,
          slotCount: 2,
          ttlHours: 24,
          verifiedPaymentRef: `PAY-FAIL-${TEST_RUN_ID}`,
        },
        adminActor
      )
    ).rejects.toThrow(/tidak mencukupi/i);

    // Create 1-slot token and revoke it -> stock returns to AVAILABLE
    const toRevoke = await generateSingleClaimToken(
      {
        productId: selfServiceProductId,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-REV-${TEST_RUN_ID}`,
      },
      adminActor
    );

    const revoked = await revokeClaimToken(toRevoke.id, "Test cancellation", adminActor);
    expect(revoked.releasedSlots).toBe(1);

    const lookupRevoked = await lookupClaimToken(toRevoke.rawToken);
    expect(lookupRevoked.status).toBe("REVOKED");
  });

  it("4. Prevents race conditions on concurrent claims, enforces idempotency, and keeps GET lookup read-only", async () => {
    const token = await generateSingleClaimToken(
      {
        productId: selfServiceProductId,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-RACE-${TEST_RUN_ID}`,
      },
      adminActor
    );

    // Read-only lookup (simulating link preview / refresh) must NOT alter stock
    const l1 = await lookupClaimToken(token.rawToken);
    const l2 = await lookupClaimToken(token.rawToken);
    expect(l1.status).toBe("READY_TO_CLAIM");
    expect(l2.status).toBe("READY_TO_CLAIM");

    // Fire 5 concurrent redeem requests with DIFFERENT idempotency keys -> EXACTLY 1 must succeed
    const raceResults = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        redeemClaimToken({
          rawToken: token.rawToken,
          idempotencyKey: `race-${TEST_RUN_ID}-${i}`,
          ipAddress: "127.0.0.1",
        })
      )
    );

    const fulfilled = raceResults.filter((r) => r.status === "fulfilled");
    const rejected = raceResults.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    const winner = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof redeemClaimToken>>>).value;
    const winnerKeyIndex = raceResults.findIndex((r) => r.status === "fulfilled");

    // Duplicate retry with the SAME idempotency key returns the exact same claim without taking new stock
    const replay = await redeemClaimToken({
      rawToken: token.rawToken,
      idempotencyKey: `race-${TEST_RUN_ID}-${winnerKeyIndex}`,
      ipAddress: "127.0.0.1",
    });
    expect(replay.isIdempotentReplay).toBe(true);
    expect(replay.claim.claimReference).toBe(winner.claim.claimReference);

    // Refreshing with authorized receipt cookie reopens the claim result safely
    const authorizedReopen = await lookupClaimToken(token.rawToken, winner.receiptCookie);
    expect(authorizedReopen.status).toBe("ALREADY_CLAIMED_AUTHORIZED");
    expect(authorizedReopen.claimDetails?.claimReference).toBe(winner.claim.claimReference);
    expect(authorizedReopen.claimDetails?.fulfillmentItems).toHaveLength(1);

    // Without receipt cookie, another browser only sees ALREADY_CLAIMED (no secret leak)
    const unauthorizedLookup = await lookupClaimToken(token.rawToken);
    expect(unauthorizedLookup.status).toBe("ALREADY_CLAIMED");
    expect(unauthorizedLookup.claimDetails).toBeUndefined();
  });

  it("5. Handles ADMIN_ASSISTED PENDING_ACTIVATION honesty, completion, and warranty replacement limits", async () => {
    await addManualInventorySlots(
      {
        productId: adminAssistedProductId,
        sourceReference: `PO-AST-${TEST_RUN_ID}`,
        entitlementCode: `AST-SEAT-${TEST_RUN_ID}`,
        fulfillmentPayload: `OFFICIAL-WORKSPACE-SEAT-${TEST_RUN_ID}`,
        slotCount: 3,
      },
      adminActor
    );

    const token = await generateSingleClaimToken(
      {
        productId: adminAssistedProductId,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-AST-${TEST_RUN_ID}`,
      },
      adminActor
    );

    const claimed = await redeemClaimToken({
      rawToken: token.rawToken,
      idempotencyKey: `assist-${TEST_RUN_ID}`,
      customerEmail: "dummy.customer@example.com",
    });
    expect(claimed.claim.status).toBe("PENDING_ACTIVATION");
    expect(claimed.claim.fulfillmentItems).toHaveLength(0);

    // Admin completes official activation with proof
    const completed = await completeActivationRequest(
      claimed.claim.claimId,
      {
        status: "COMPLETED",
        activationProof: "Official workspace invite sent to dummy.customer@example.com",
      },
      adminActor
    );
    expect(completed.status).toBe("COMPLETED");

    // Issue warranty replacement (1st time succeeds, marks old slot REPLACED)
    const replacement = await issueWarrantyReplacement(
      {
        originalClaimId: claimed.claim.claimId,
        issueCategory: "INVITE_EXPIRED",
        reason: "Customer missed official invite window",
        externalProviderRevoked: false,
        replacementTtlHours: 24,
      },
      adminActor
    );
    expect(replacement.replacementToken.claimUrl).toContain("/claim/hd_clm_");
    expect(replacement.replacementHistory.localSlotRevoked).toBe(true);
    expect(replacement.replacementHistory.externalProviderRevoked).toBe(false);

    // 2nd unauthorized repeated replacement must be blocked
    await expect(
      issueWarrantyReplacement(
        {
          originalClaimId: claimed.claim.claimId,
          issueCategory: "OTHER",
          reason: "Duplicate warranty attempt",
          externalProviderRevoked: false,
          replacementTtlHours: 24,
        },
        adminActor
      )
    ).rejects.toThrow(/batas penggantian/i);
  });

  it("6. Handles expired token sweep, Telegram update deduplication, Telegram outage resilience, rate limiting, and safe CSV export", async () => {
    // Expired token release test
    const tok = await generateSingleClaimToken(
      {
        productId: adminAssistedProductId,
        slotCount: 1,
        ttlHours: 1,
        verifiedPaymentRef: `PAY-EXP-${TEST_RUN_ID}`,
      },
      adminActor
    );
    await prisma.claimToken.update({
      where: { id: tok.id },
      data: { expiresAt: new Date(Date.now() - 60000) },
    });
    const swept = await sweepExpiredTokensAndReservations();
    expect(swept.expiredTokens).toBeGreaterThanOrEqual(1);
    expect(swept.releasedSlots).toBeGreaterThanOrEqual(1);

    const tokenRow = await prisma.claimToken.findUniqueOrThrow({ where: { id: tok.id } });
    expect(tokenRow.status).toBe(ClaimTokenStatus.EXPIRED);

    // Telegram update deduplication
    const fakeUpdateId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 100000);
    expect(await claimTelegramUpdateId(fakeUpdateId)).toBe(true);
    expect(await claimTelegramUpdateId(fakeUpdateId)).toBe(false);

    // Telegram outage resilience: failing sender marks outbox FAILED with backoff, does not crash
    await prisma.notificationOutbox.create({
      data: {
        dedupeKey: `outage-test-${TEST_RUN_ID}`,
        eventType: "SYSTEM_ERROR",
        targetChatId: "123456789",
        title: "Outage Test",
        body: "Testing exponential backoff",
      },
    });
    vi.stubEnv("TELEGRAM_BOT_ENABLED", "true");
    try {
      const dispatchRes = await dispatchPendingNotifications(async () => {
        throw new Error("Simulated Telegram API 503 Outage");
      });
      expect(dispatchRes.failed).toBeGreaterThanOrEqual(1);
    } finally {
      vi.unstubAllEnvs();
    }

    // Rate limiting enforcement
    const rlKey = `test-rl-${TEST_RUN_ID}`;
    await assertRateLimit(rlKey, 2, 60);
    await assertRateLimit(rlKey, 2, 60);
    await expect(assertRateLimit(rlKey, 2, 60)).rejects.toThrow(/terlalu banyak/i);

    // Safe CSV export excludes encrypted payloads & full raw tokens (only short 14-char prefix)
    const csv = await exportSafeClaimsCsv();
    expect(csv).toContain("claim_reference");
    expect(csv).not.toContain("v1:");
    expect(csv).not.toMatch(/hd_clm_[A-Za-z0-9_-]{20,}/);
  });

  it("7. Parses structured '|' lines with whitespace trimming, optional notes, line-numbered errors, 2FA/password rejection, and decrypted structured customer fields", async () => {
    const rawStructured = [
      `  team.seat.${TEST_RUN_ID.toLowerCase()}@homedigital.id  |  INVITE-CODE-001  |  https://support.homedigital.id/guide  |  Paket 1 Bulan  `,
      `team.seat.${TEST_RUN_ID.toLowerCase()}@homedigital.id | INVITE-CODE-002 | https://support.homedigital.id/guide`,
      `broken@homedigital.id | ONLY_TWO_COLS`,
      `otp@homedigital.id | INVITE-CODE-003 | 123456 | Should reject 6-digit OTP`,
      `pw@homedigital.id | password: leaked123 | https://support.homedigital.id/guide`,
    ].join("\n");

    const preview = await previewInventoryImport({
      productId: selfServiceProductId,
      format: "PIPE_STRUCTURED",
      rawContent: rawStructured,
      allowDuplicateLines: true,
    });

    expect(preview.summary.totalLines).toBe(5);
    expect(preview.summary.validCount).toBe(2);
    expect(preview.summary.invalidCount).toBe(3);

    // Line 1 auto-trimmed & parsed into 4 structured fields
    expect(preview.rows[0]?.structured).toEqual({
      version: "structured_v1",
      email: `team.seat.${TEST_RUN_ID.toLowerCase()}@homedigital.id`,
      accessCode: "INVITE-CODE-001",
      supportLink: "https://support.homedigital.id/guide",
      notes: "Paket 1 Bulan",
    });

    // Line 2 optional notes empty string
    expect(preview.rows[1]?.structured?.notes).toBe("");

    // Exact line numbers reported for invalid lines 3, 4, 5
    expect(preview.rows[2]?.errors.join(" ")).toContain("Baris 3");
    expect(preview.rows[3]?.errors.join(" ")).toContain("Baris 4");
    expect(preview.rows[4]?.errors.join(" ")).toContain("Baris 5");

    const committed = await commitInventoryImport(
      {
        productId: selfServiceProductId,
        format: "PIPE_STRUCTURED",
        rawContent: rawStructured,
        allowDuplicateLines: true,
      },
      adminActor
    );
    expect(committed.importedCount).toBe(2);

    // Verify encrypted at rest and decrypted into structured fields on customer claim
    const tok = await generateSingleClaimToken(
      {
        productId: selfServiceProductId,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-STRUCT-${TEST_RUN_ID}`,
      },
      adminActor
    );

    const redeemed = await redeemClaimToken({
      rawToken: tok.rawToken,
      idempotencyKey: `struct-claim-${TEST_RUN_ID}`,
      ipAddress: "127.0.0.1",
    });
    const item = redeemed.claim.fulfillmentItems[0];
    expect(item?.structured?.email).toBe(`team.seat.${TEST_RUN_ID.toLowerCase()}@homedigital.id`);
    expect(item?.structured?.supportLink).toBe("https://support.homedigital.id/guide");
  });
});
