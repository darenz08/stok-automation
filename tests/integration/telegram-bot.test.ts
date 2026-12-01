import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@home-digital/database";
import {
  createProduct,
  addManualInventorySlots,
  dispatchPendingNotifications,
  redeemClaimToken,
  generateSingleClaimToken,
} from "@home-digital/core";
import { createAdminBot } from "../../apps/telegram-bot/src/bot.js";

const RUN_ID = crypto.randomBytes(3).toString("hex").toUpperCase();
const AUTHORIZED_TG_ID = BigInt(900000000 + Math.floor(Math.random() * 999999));
const UNAUTHORIZED_TG_ID = BigInt(800000000 + Math.floor(Math.random() * 999999));

describe("Telegram Admin Bot — Mocked Local Integration Suite", () => {
  let productId: string;
  let adminId: string;
  let sentMessages: Array<{ method: string; payload: Record<string, unknown> }> = [];
  let bot: ReturnType<typeof createAdminBot>;
  let updateSeq = Math.floor(Date.now() / 1000) * 100;

  beforeAll(async () => {
    const admin = await prisma.adminUser.findFirstOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL || "admin@homedigital.local" },
    });
    adminId = admin.id;

    await prisma.telegramAdmin.upsert({
      where: { telegramUserId: AUTHORIZED_TG_ID },
      create: {
        telegramUserId: AUTHORIZED_TG_ID,
        adminUserId: adminId,
        displayLabel: `Mock Admin ${RUN_ID}`,
        isActive: true,
      },
      update: { isActive: true, adminUserId: adminId },
    });

    const prod = await createProduct(
      {
        code: `TG-MOCK-${RUN_ID}`,
        name: `Telegram Mock Product ${RUN_ID}`,
        description: "Dummy product for mocked Telegram bot test",
        activationMode: "SELF_SERVICE",
        activationInstructions: "Official voucher code",
        warrantyDays: 30,
        maxSlotsPerToken: 3,
        lowStockThreshold: 2,
        isActive: true,
      },
      { id: adminId, label: admin.email }
    );
    productId = prod.id;

    await addManualInventorySlots(
      {
        productId,
        sourceReference: `TG-SRC-${RUN_ID}`,
        entitlementCode: `TG-ENT-${RUN_ID}`,
        fulfillmentPayload: `https://official.example/redeem/TG-${RUN_ID}`,
        slotCount: 3,
      },
      { id: adminId, label: admin.email }
    );

    bot = createAdminBot("000000000:MOCK_TOKEN_FOR_LOCAL_TESTING_ONLY_12345");
    bot.botInfo = {
      id: 123456789,
      is_bot: true,
      first_name: "HOME DIGITAL Mock Bot",
      username: "hd_mock_admin_bot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
    };

    bot.api.config.use(async (_prev, method, payload) => {
      sentMessages.push({ method, payload: payload as Record<string, unknown> });
      return {
        ok: true,
        result: {
          message_id: sentMessages.length,
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(AUTHORIZED_TG_ID), type: "private" },
          text: "mocked",
        },
      } as any;
    });
  });

  afterAll(async () => {
    await prisma.telegramAdmin.deleteMany({ where: { telegramUserId: AUTHORIZED_TG_ID } });
    await prisma.$disconnect();
  });

  function makeCallbackUpdate(userId: bigint, data: string) {
    updateSeq += 1;
    return {
      update_id: updateSeq,
      callback_query: {
        id: `cb_${updateSeq}`,
        from: { id: Number(userId), is_bot: false, first_name: "Admin" },
        chat_instance: "mock_instance",
        data,
        message: {
          message_id: 10,
          date: Math.floor(Date.now() / 1000),
          chat: { id: Number(userId), type: "private" as const, first_name: "Admin" },
          text: "Menu",
        },
      },
    };
  }

  it("blocks unauthorized Telegram User IDs and ignores group chats", async () => {
    sentMessages = [];
    updateSeq += 1;
    await bot.handleUpdate({
      update_id: updateSeq,
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(UNAUTHORIZED_TG_ID), type: "private", first_name: "Stranger" },
        from: { id: Number(UNAUTHORIZED_TG_ID), is_bot: false, first_name: "Stranger" },
        text: "/start",
        entities: [{ type: "bot_command", offset: 0, length: 6 }],
      },
    });
    expect(sentMessages.some((m) => String(m.payload.text).includes("Akses ditolak"))).toBe(true);

    // Group chat must be silently ignored
    sentMessages = [];
    updateSeq += 1;
    await bot.handleUpdate({
      update_id: updateSeq,
      message: {
        message_id: 2,
        date: Math.floor(Date.now() / 1000),
        chat: { id: -100123456, type: "supergroup", title: "Random Group" },
        from: { id: Number(AUTHORIZED_TG_ID), is_bot: false, first_name: "Admin" },
        text: "/start",
      },
    });
    expect(sentMessages).toHaveLength(0);
  });

  it("handles Cek Stok, Generate Token, Revoke Token, and Outbox Notification dispatch using shared backend", async () => {
    // 1. Cek Stok
    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "menu:check_stock"));
    const stockMsg = sentMessages.find((m) => m.method === "editMessageText");
    expect(String(stockMsg?.payload.text)).toContain(`TG-MOCK-${RUN_ID}`);
    expect(String(stockMsg?.payload.text)).toContain("Tersedia: <b>3</b>");

    // 2. Generate Token guided flow (product -> slots -> ttl -> confirm)
    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, `tok_prod:single:${productId}`));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "tok_slots:1"));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "tok_ttl:24"));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "tok_confirm:yes"));

    const confirmMsg = sentMessages
      .filter((m) => m.method === "editMessageText")
      .pop();
    expect(String(confirmMsg?.payload.text)).toContain("Claim Token Berhasil Diterbitkan");
    expect(String(confirmMsg?.payload.text)).toContain("/claim/hd_clm_");

    // Verify DB token & reservation were created
    const createdToken = await prisma.claimToken.findFirstOrThrow({
      where: { productId, status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
    });

    // 3. Revoke Token via callback confirmation
    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, `rev_do:${createdToken.id}`));
    const revokeMsg = sentMessages.find((m) => m.method === "editMessageText");
    expect(String(revokeMsg?.payload.text)).toContain("Token dibatalkan");
    expect(String(revokeMsg?.payload.text)).toContain("1 slot dikembalikan");

    // 4. Outbox notification delivery via mocked sender
    const delivered: Array<{ chatId: string; text: string }> = [];
    await prisma.notificationOutbox.updateMany({
      where: { dedupeKey: `token-created-${createdToken.id}` },
      data: { targetChatId: AUTHORIZED_TG_ID.toString() },
    });
    const res = await dispatchPendingNotifications(async (chatId, text) => {
      delivered.push({ chatId, text });
    });
    expect(res.sent).toBeGreaterThanOrEqual(1);
    expect(delivered.some((d) => d.text.includes("Claim Token Dibuat"))).toBe(true);
  });

  it("supports Duplicate Stock Support via Telegram (10 identical multiline refs, 100-slot single ref, preview, compliance guard, and exact 1-slot customer claim)", async () => {
    // A. Multiline 10 identical email references + 1 prohibited password line with duplicate toggle ON
    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, `stk_prod:${productId}`));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_toggle_dup"));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_mode:multiline"));

    const identicalLines = [
      ...Array.from({ length: 10 }, () => `workspace.team.${RUN_ID.toLowerCase()}@homedigital.id`),
      "bad.row | password: shared_secret_blocked",
    ].join("\n");

    updateSeq += 1;
    await bot.handleUpdate({
      update_id: updateSeq,
      message: {
        message_id: 50,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(AUTHORIZED_TG_ID), type: "private", first_name: "Admin" },
        from: { id: Number(AUTHORIZED_TG_ID), is_bot: false, first_name: "Admin" },
        text: identicalLines,
      },
    });

    const previewMsg = sentMessages.find((m) => m.method === "sendMessage");
    expect(String(previewMsg?.payload.text)).toContain("Preview Import Stok");
    expect(String(previewMsg?.payload.text)).toContain("Valid (akan disimpan): <b>10 slot</b>");
    expect(String(previewMsg?.payload.text)).toContain("Tidak Valid / Ditolak: <b>1</b>");

    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_confirm:multiline"));
    const commitMsg = sentMessages.find((m) => m.method === "editMessageText");
    expect(String(commitMsg?.payload.text)).toContain("10 slot stok berhasil disimpan");

    // B. Single reference + 100 slots shortcut (no retyping) with duplicate batch toggle ON
    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, `stk_prod:${productId}`));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_toggle_dup"));
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_mode:single"));

    updateSeq += 1;
    await bot.handleUpdate({
      update_id: updateSeq,
      message: {
        message_id: 51,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(AUTHORIZED_TG_ID), type: "private", first_name: "Admin" },
        from: { id: Number(AUTHORIZED_TG_ID), is_bot: false, first_name: "Admin" },
        text: `workspace.team.${RUN_ID.toLowerCase()}@homedigital.id | https://official.example/invite/team-${RUN_ID}`,
      },
    });

    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_qty:100"));
    const singlePreview = sentMessages
      .filter((m) => m.method === "editMessageText")
      .pop();
    expect(String(singlePreview?.payload.text)).toContain("100 slot");

    sentMessages = [];
    await bot.handleUpdate(makeCallbackUpdate(AUTHORIZED_TG_ID, "stk_confirm:single"));
    const singleCommitted = sentMessages.find((m) => m.method === "editMessageText");
    expect(String(singleCommitted?.payload.text)).toContain("100 slot stok unik berhasil disimpan");

    // Verify DB has 3 (initial) + 10 + 100 = 113 AVAILABLE unique slots
    const availableBefore = await prisma.inventorySlot.count({
      where: { productId, status: "AVAILABLE" },
    });
    expect(availableBefore).toBe(113);

    // C. Generate 1-slot token & customer claims -> stock decreases by EXACTLY 1 (113 -> 112)
    const token = await generateSingleClaimToken(
      {
        productId,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-DUP-SYNC-${RUN_ID}`,
      },
      { id: adminId, label: "tg:admin" }
    );

    const claimRes = await redeemClaimToken({
      rawToken: token.rawToken,
      idempotencyKey: `dup-sync-claim-${RUN_ID}`,
      ipAddress: "127.0.0.1",
    });
    expect(claimRes.claim.status).toBe("COMPLETED");

    const availableAfter = await prisma.inventorySlot.count({
      where: { productId, status: "AVAILABLE" },
    });
    const claimedAfter = await prisma.inventorySlot.count({
      where: { productId, status: "CLAIMED" },
    });
    expect(availableAfter).toBe(112);
    expect(claimedAfter).toBe(1);
  });
});
