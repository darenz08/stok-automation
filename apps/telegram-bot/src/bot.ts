import { Bot, Context, InlineKeyboard } from "grammy";
import { prisma, AuditActorType } from "@home-digital/database";
import {
  getEnv,
  getTelegramWhitelistIds,
  formatJakartaDateTime,
  hasPermission,
  logger,
} from "@home-digital/config";
import {
  resolveTelegramAdmin,
  listProducts,
  generateSingleClaimToken,
  generateBulkClaimTokens,
  listClaimTokens,
  revokeClaimToken,
  listClaimTransactions,
  getDashboardOverview,
  getSystemHealth,
  listWarrantyReplacements,
  addManualInventorySlots,
  sweepExpiredTokensAndReservations,
} from "@home-digital/core";

export interface AuthorizedTelegramActor {
  telegramUserId: bigint;
  adminId: string;
  email: string;
  name: string;
  roleCode: string;
  permissions: string[];
}

export type BotContext = Context & {
  adminActor?: AuthorizedTelegramActor;
};

interface DraftTokenFlow {
  step: "SELECT_SLOTS" | "SELECT_TTL" | "CONFIRM" | "BULK_QTY";
  productId: string;
  productName: string;
  slotCount: number;
  ttlHours: number;
  quantity: number;
}

const draftFlows = new Map<string, DraftTokenFlow>();
const pendingTextActions = new Map<string, { type: "SEARCH_TOKEN" | "ADD_STOCK" }>();

export function buildMainMenuKeyboard(): InlineKeyboard {
  const dashboardUrl = `${getEnv().APP_URL.replace(/\/+$/, "")}/admin`;
  return new InlineKeyboard()
    .text("🔑 Generate Token", "menu:gen_token")
    .text("📦 Generate Bulk Token", "menu:gen_bulk")
    .row()
    .text("📊 Cek Stok", "menu:check_stock")
    .text("➕ Tambah Stok", "menu:add_stock")
    .row()
    .text("🔍 Cari Token", "menu:search_token")
    .text("🚫 Batalkan Token", "menu:revoke_token")
    .row()
    .text("🧾 Riwayat Klaim", "menu:claims:1")
    .text("🛡 Kelola Garansi", "menu:warranty")
    .row()
    .text("📈 Statistik", "menu:stats")
    .text("💚 System Status", "menu:health")
    .row()
    .url("🌐 Buka Dashboard Website", dashboardUrl);
}

/**
 * Deduplicates Telegram updates using PostgreSQL (no Redis required).
 * Returns true if the update is new and should be processed, false if duplicate.
 */
export async function claimTelegramUpdateId(updateId: number): Promise<boolean> {
  try {
    await prisma.telegramProcessedUpdate.create({
      data: { updateId: BigInt(updateId) },
    });
    return true;
  } catch {
    return false;
  }
}

export function createAdminBot(token: string): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);

  // 1. Update deduplication middleware
  bot.use(async (ctx, next) => {
    const updateId = ctx.update?.update_id;
    if (typeof updateId === "number") {
      const isNew = await claimTelegramUpdateId(updateId);
      if (!isNew) {
        logger.info("Skipped duplicate Telegram update", { updateId });
        return;
      }
    }
    await next();
  });

  // 2. Private chat & strict numeric Telegram User ID whitelist + RBAC middleware
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private") {
      return; // Strictly ignore groups/channels
    }
    const fromId = ctx.from?.id;
    if (!fromId) return;

    const tgId = BigInt(fromId);
    const envWhitelist = getTelegramWhitelistIds();
    const dbAdmin = await resolveTelegramAdmin(tgId);

    // Must be registered in DB TelegramAdmin (and if env whitelist is set, must also match)
    if (!dbAdmin || (envWhitelist.length > 0 && !envWhitelist.includes(tgId))) {
      await ctx.reply(
        "⛔ Akses ditolak. Telegram User ID Anda tidak terdaftar dalam whitelist administrator HOME DIGITAL."
      );
      return;
    }

    ctx.adminActor = {
      telegramUserId: tgId,
      adminId: dbAdmin.adminId,
      email: dbAdmin.email,
      name: dbAdmin.name,
      roleCode: dbAdmin.roleCode,
      permissions: dbAdmin.permissions,
    };
    await next();
  });

  bot.command(["start", "menu"], async (ctx) => {
    const actor = ctx.adminActor!;
    await ctx.reply(
      `👋 *HOME DIGITAL — ChatGPT Claim Center*\nAdmin: ${actor.name} (${actor.roleCode})\n\nPilih menu operasional di bawah ini:`,
      { parse_mode: "Markdown", reply_markup: buildMainMenuKeyboard() }
    );
  });

  // Menu callbacks
  bot.callbackQuery("menu:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📋 *Menu Utama Admin HOME DIGITAL*", {
      parse_mode: "Markdown",
      reply_markup: buildMainMenuKeyboard(),
    });
  });

  // 1 & 2. Generate Token / Bulk Token
  bot.callbackQuery(/^menu:(gen_token|gen_bulk)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const actor = ctx.adminActor!;
    if (!hasPermission(actor.permissions, "tokens:write")) {
      await ctx.reply("⛔ Role Anda tidak memiliki izin membuat token.");
      return;
    }
    const isBulk = ctx.match[1] === "gen_bulk";
    const products = await listProducts(false);
    const kb = new InlineKeyboard();
    for (const p of products) {
      kb.text(
        `${p.name} (Stok: ${p.stockStats.available})`,
        `tok_prod:${isBulk ? "bulk" : "single"}:${p.id}`
      ).row();
    }
    kb.text("⬅️ Kembali", "menu:home");
    await ctx.editMessageText(
      isBulk
        ? "📦 *Generate Bulk Token* — Pilih jenis akses:"
        : "🔑 *Generate Token* — Pilih jenis akses:",
      { parse_mode: "Markdown", reply_markup: kb }
    );
  });

  bot.callbackQuery(/^tok_prod:(single|bulk):([0-9a-f-]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const mode = ctx.match[1]!;
    const productId = ctx.match[2]!;
    const products = await listProducts(false);
    const product = products.find((p) => p.id === productId);
    if (!product) return;

    const userKey = ctx.adminActor!.telegramUserId.toString();
    draftFlows.set(userKey, {
      step: "SELECT_SLOTS",
      productId: product.id,
      productName: product.name,
      slotCount: 1,
      ttlHours: 24,
      quantity: mode === "bulk" ? 5 : 1,
    });

    const kb = new InlineKeyboard();
    for (const s of [1, 2, 3, 5].filter((n) => n <= product.maxSlotsPerToken)) {
      kb.text(`${s} Slot`, `tok_slots:${s}`);
    }
    kb.row().text("⬅️ Batal", "menu:home");

    await ctx.editMessageText(
      `Produk: *${product.name}*\nMode: ${mode === "bulk" ? "Bulk (5 token)" : "Satuan"}\n\nPilih jumlah slot per token:`,
      { parse_mode: "Markdown", reply_markup: kb }
    );
  });

  bot.callbackQuery(/^tok_slots:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const userKey = ctx.adminActor!.telegramUserId.toString();
    const draft = draftFlows.get(userKey);
    if (!draft) return;

    draft.slotCount = Number(ctx.match[1]);
    draft.step = "SELECT_TTL";

    const kb = new InlineKeyboard()
      .text("6 Jam", "tok_ttl:6")
      .text("24 Jam", "tok_ttl:24")
      .text("72 Jam", "tok_ttl:72")
      .row()
      .text("⬅️ Batal", "menu:home");

    await ctx.editMessageText(
      `Produk: *${draft.productName}*\nSlot/Token: ${draft.slotCount}\n\nPilih masa berlaku token:`,
      { parse_mode: "Markdown", reply_markup: kb }
    );
  });

  bot.callbackQuery(/^tok_ttl:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const userKey = ctx.adminActor!.telegramUserId.toString();
    const draft = draftFlows.get(userKey);
    if (!draft) return;

    draft.ttlHours = Number(ctx.match[1]);
    draft.step = "CONFIRM";

    const kb = new InlineKeyboard()
      .text("✅ Konfirmasi & Terbitkan", "tok_confirm:yes")
      .row()
      .text("❌ Batal", "menu:home");

    await ctx.editMessageText(
      `⚠️ *Konfirmasi Penerbitan Token*\n\nProduk: ${draft.productName}\nJumlah Token: ${draft.quantity}\nSlot per Token: ${draft.slotCount}\nMasa Berlaku: ${draft.ttlHours} jam\n\nStok akan direservasi secara atomik.`,
      { parse_mode: "Markdown", reply_markup: kb }
    );
  });

  bot.callbackQuery("tok_confirm:yes", async (ctx) => {
    await ctx.answerCallbackQuery();
    const actor = ctx.adminActor!;
    const userKey = actor.telegramUserId.toString();
    const draft = draftFlows.get(userKey);
    if (!draft) return;
    draftFlows.delete(userKey);

    try {
      const paymentRef = `TG-VERIFIED-${Date.now().toString().slice(-6)}`;
      const actorMeta = {
        id: actor.adminId,
        label: `tg:${actor.email}`,
        type: AuditActorType.ADMIN_TELEGRAM,
      };

      if (draft.quantity > 1) {
        const tokens = await generateBulkClaimTokens(
          {
            productId: draft.productId,
            quantity: draft.quantity,
            slotCount: draft.slotCount,
            ttlHours: draft.ttlHours,
            verifiedPaymentRef: paymentRef,
          },
          actorMeta
        );
        const lines = tokens
          .map((t, i) => `${i + 1}. \`${t.claimUrl}\``)
          .join("\n");
        await ctx.editMessageText(
          `✅ *${tokens.length} Bulk Claim Token Berhasil Diterbitkan*\nRef: ${paymentRef}\n\n${lines}\n\n⚠️ Link hanya ditampilkan sekali.`,
          { parse_mode: "Markdown", reply_markup: buildMainMenuKeyboard() }
        );
      } else {
        const created = await generateSingleClaimToken(
          {
            productId: draft.productId,
            slotCount: draft.slotCount,
            ttlHours: draft.ttlHours,
            verifiedPaymentRef: paymentRef,
          },
          actorMeta
        );
        await ctx.editMessageText(
          `✅ *Claim Token Berhasil Diterbitkan*\n\nProduk: ${created.productName}\nSlot: ${created.slotCount}\nKedaluwarsa: ${formatJakartaDateTime(created.expiresAt)}\nRef: ${created.verifiedPaymentRef}\n\n🔗 Claim Link (ditampilkan sekali):\n\`${created.claimUrl}\``,
          { parse_mode: "Markdown", reply_markup: buildMainMenuKeyboard() }
        );
      }
    } catch (err) {
      await ctx.editMessageText(
        `❌ Gagal menerbitkan token: ${err instanceof Error ? err.message : "Error"}`,
        { reply_markup: buildMainMenuKeyboard() }
      );
    }
  });

  // 3. Cek Stok
  bot.callbackQuery("menu:check_stock", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sweepExpiredTokensAndReservations();
    const products = await listProducts(true);
    const lines = products.map(
      (p) =>
        `• *${p.name}* (\`${p.code}\`)\n  Tersedia: *${p.stockStats.available}* | Reservasi: ${p.stockStats.reserved} | Terpakai: ${p.stockStats.claimed}`
    );
    await ctx.editMessageText(`📊 *Status Inventaris Stok*\n\n${lines.join("\n\n")}`, {
      parse_mode: "Markdown",
      reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
    });
  });

  // 4. Tambah Stok (guided single-line format without exposing credentials)
  bot.callbackQuery("menu:add_stock", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!hasPermission(ctx.adminActor!.permissions, "inventory:write")) {
      await ctx.reply("⛔ Role Anda tidak memiliki izin menambah stok.");
      return;
    }
    pendingTextActions.set(ctx.adminActor!.telegramUserId.toString(), { type: "ADD_STOCK" });
    await ctx.editMessageText(
      `➕ *Tambah Stok Cepat*\n\nKirim pesan dengan format:\n\`PRODUCT_CODE | ENTITLEMENT_CODE | PAYLOAD_RESMI | SOURCE_REF\`\n\n⚠️ Jangan pernah mengirim password/cookie/OTP bersama. Untuk bulk import CSV/TXT gunakan Dashboard Website.`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().text("⬅️ Batal", "menu:home"),
      }
    );
  });

  // 5. Cari Token
  bot.callbackQuery("menu:search_token", async (ctx) => {
    await ctx.answerCallbackQuery();
    pendingTextActions.set(ctx.adminActor!.telegramUserId.toString(), { type: "SEARCH_TOKEN" });
    await ctx.editMessageText(
      "🔍 Kirim *prefix token* atau *referensi pembayaran* yang ingin dicari:",
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().text("⬅️ Batal", "menu:home"),
      }
    );
  });

  // 6. Batalkan Token (lists ACTIVE tokens with confirmation)
  bot.callbackQuery("menu:revoke_token", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!hasPermission(ctx.adminActor!.permissions, "tokens:revoke")) {
      await ctx.reply("⛔ Role Anda tidak memiliki izin membatalkan token.");
      return;
    }
    const active = await listClaimTokens({ status: "ACTIVE", page: 1, pageSize: 8 });
    const kb = new InlineKeyboard();
    for (const t of active.items) {
      kb.text(`🚫 ${t.tokenPrefix}... (${t.verifiedPaymentRef})`, `rev_ask:${t.id}`).row();
    }
    kb.text("⬅️ Menu Utama", "menu:home");
    await ctx.editMessageText(
      active.items.length === 0
        ? "Tidak ada token ACTIVE saat ini."
        : "🚫 Pilih token ACTIVE yang ingin dibatalkan (operasi berisiko memerlukan konfirmasi):",
      { reply_markup: kb }
    );
  });

  bot.callbackQuery(/^rev_ask:([0-9a-f-]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1]!;
    const kb = new InlineKeyboard()
      .text("⚠️ Ya, Batalkan & Lepas Stok", `rev_do:${id}`)
      .row()
      .text("⬅️ Kembali", "menu:revoke_token");
    await ctx.editMessageText(
      "Konfirmasi pembatalan token ini? Token akan berstatus REVOKED dan slot reservasi dikembalikan ke AVAILABLE.",
      { reply_markup: kb }
    );
  });

  bot.callbackQuery(/^rev_do:([0-9a-f-]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const actor = ctx.adminActor!;
    try {
      const res = await revokeClaimToken(ctx.match[1]!, "Dibatalkan via Telegram Admin Bot", {
        id: actor.adminId,
        label: `tg:${actor.email}`,
        type: AuditActorType.ADMIN_TELEGRAM,
      });
      await ctx.editMessageText(
        `✅ Token dibatalkan. ${res.releasedSlots} slot dikembalikan ke stok tersedia.`,
        { reply_markup: buildMainMenuKeyboard() }
      );
    } catch (err) {
      await ctx.editMessageText(
        `❌ Gagal membatalkan token: ${err instanceof Error ? err.message : "Error"}`,
        { reply_markup: buildMainMenuKeyboard() }
      );
    }
  });

  // 7. Riwayat Klaim (paginated)
  bot.callbackQuery(/^menu:claims:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const page = Math.max(1, Number(ctx.match[1]));
    const data = await listClaimTransactions({ page, pageSize: 5 });
    const lines = data.items.map(
      (c) =>
        `• \`${c.claimReference}\` — ${c.claimToken.product.code}\n  Status: *${c.status}* | ${formatJakartaDateTime(c.claimedAt)}`
    );
    const kb = new InlineKeyboard();
    if (page > 1) kb.text("◀️ Prev", `menu:claims:${page - 1}`);
    if (page * 5 < data.total) kb.text("Next ▶️", `menu:claims:${page + 1}`);
    kb.row().text("⬅️ Menu Utama", "menu:home");
    await ctx.editMessageText(
      `🧾 *Riwayat Klaim (Hal ${page})*\n\n${lines.join("\n\n") || "Belum ada klaim."}`,
      { parse_mode: "Markdown", reply_markup: kb }
    );
  });

  // 8. Kelola Garansi
  bot.callbackQuery("menu:warranty", async (ctx) => {
    await ctx.answerCallbackQuery();
    const data = await listWarrantyReplacements({ page: 1, pageSize: 5 });
    const lines = data.items.map(
      (w) =>
        `• Klaim \`${w.originalClaim.claimReference}\` -> Token \`${w.replacementToken.tokenPrefix}...\` (${formatJakartaDateTime(w.createdAt)})`
    );
    await ctx.editMessageText(
      `🛡 *Riwayat Garansi Terbaru*\n\n${
        lines.join("\n") || "Belum ada penggantian garansi."
      }\n\nℹ️ Penerbitan penggantian garansi berisiko tinggi dilakukan melalui Dashboard Website untuk audit penuh.`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // 9. Statistik
  bot.callbackQuery("menu:stats", async (ctx) => {
    await ctx.answerCallbackQuery();
    const { kpis } = await getDashboardOverview();
    await ctx.editMessageText(
      `📈 *Statistik HOME DIGITAL*\n\nStok Tersedia: *${kpis.stockAvailable}*\nStok Reservasi: *${kpis.stockReserved}*\nStok Terpakai: *${kpis.stockClaimed}*\nToken Aktif: *${kpis.tokensActive}*\nToken Kedaluwarsa: *${kpis.tokensExpired}*\nKlaim Berhasil: *${kpis.claimsSucceeded}*\nMenunggu Aktivasi: *${kpis.pendingActivations}*`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // 10. System Status
  bot.callbackQuery("menu:health", async (ctx) => {
    await ctx.answerCallbackQuery();
    const health = await getSystemHealth();
    await ctx.editMessageText(
      `💚 *System Status*\n\nStatus: *${health.status}*\nDatabase: ${
        health.database.connected ? "Connected" : "DOWN"
      } (${health.database.latencyMs} ms)\nMemori: ${health.memoryMb} MB\nOutbox Pending: ${
        health.outbox.pendingNotifications
      }\nOutbox Failed: ${health.outbox.failedNotifications}`,
      {
        parse_mode: "Markdown",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // Text handler for Search Token & Quick Add Stock
  bot.on("message:text", async (ctx) => {
    const actor = ctx.adminActor!;
    const userKey = actor.telegramUserId.toString();
    const pending = pendingTextActions.get(userKey);
    if (!pending) return;
    pendingTextActions.delete(userKey);

    const text = ctx.message.text.trim();
    if (pending.type === "SEARCH_TOKEN") {
      const results = await listClaimTokens({ search: text, page: 1, pageSize: 5 });
      const lines = results.items.map(
        (t) =>
          `• \`${t.tokenPrefix}...\` | ${t.status} | Ref: ${t.verifiedPaymentRef} | Exp: ${formatJakartaDateTime(t.expiresAt)}`
      );
      await ctx.reply(
        `🔍 *Hasil Pencarian "${text}"*\n\n${lines.join("\n") || "Tidak ditemukan."}`,
        { parse_mode: "Markdown", reply_markup: buildMainMenuKeyboard() }
      );
    } else if (pending.type === "ADD_STOCK") {
      const parts = text.split("|").map((p) => p.trim());
      if (parts.length < 3) {
        await ctx.reply("❌ Format tidak valid. Gunakan: PRODUCT_CODE | ENTITLEMENT_CODE | PAYLOAD_RESMI | SOURCE_REF");
        return;
      }
      const [productCode, entitlementCode, payload, sourceRef] = parts;
      const product = await prisma.product.findUnique({ where: { code: productCode! } });
      if (!product) {
        await ctx.reply(`❌ Produk dengan kode ${productCode} tidak ditemukan.`);
        return;
      }
      try {
        const added = await addManualInventorySlots(
          {
            productId: product.id,
            sourceReference: sourceRef || "TELEGRAM_QUICK_ADD",
            entitlementCode: entitlementCode!,
            fulfillmentPayload: payload!,
            slotCount: 1,
          },
          { id: actor.adminId, label: `tg:${actor.email}`, type: AuditActorType.ADMIN_TELEGRAM }
        );
        await ctx.reply(`✅ ${added.createdSlots.length} slot stok berhasil ditambahkan ke ${product.name}.`, {
          reply_markup: buildMainMenuKeyboard(),
        });
      } catch (err) {
        await ctx.reply(`❌ Gagal menambah stok: ${err instanceof Error ? err.message : "Error"}`);
      }
    }
  });

  bot.catch((err) => {
    logger.error("Telegram bot runtime error", { error: err.message });
  });

  return bot;
}
