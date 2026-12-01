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
  previewInventoryImport,
  commitInventoryImport,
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

interface DraftStockFlow {
  step: "CHOOSE_MODE" | "WAIT_MULTILINE" | "CONFIRM_MULTILINE" | "WAIT_SINGLE_REF" | "CHOOSE_SLOT_COUNT" | "WAIT_CUSTOM_SLOTS" | "CONFIRM_SINGLE";
  productId: string;
  productCode: string;
  productName: string;
  rawContent?: string;
  previewMessageId?: number;
  singleReference?: string;
  singlePayload?: string;
  slotCount?: number;
}

const draftFlows = new Map<string, DraftTokenFlow>();
const stockFlows = new Map<string, DraftStockFlow>();
const pendingTextActions = new Map<string, { type: "SEARCH_TOKEN" }>();

function escHtml(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildMainMenuKeyboard(): InlineKeyboard {
  const dashboardUrl = `${getEnv().APP_URL.replace(/\/+$/, "")}/admin`;
  const kb = new InlineKeyboard()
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
    .row();

  // Telegram inline URL buttons only accept public https:// URLs (rejects http://localhost)
  if (dashboardUrl.startsWith("https://")) {
    kb.url("🌐 Buka Dashboard Website", dashboardUrl);
  } else {
    kb.text("🌐 Buka Dashboard Website", "menu:dashboard_url");
  }
  return kb;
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
    stockFlows.delete(actor.telegramUserId.toString());
    await ctx.reply(
      `👋 <b>HOME DIGITAL — ChatGPT Claim Center</b>\nAdmin: ${escHtml(actor.name)} (<code>${escHtml(actor.roleCode)}</code>)\n\nPilih menu operasional di bawah ini:`,
      { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
    );
  });

  // Menu callbacks
  bot.callbackQuery("menu:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    stockFlows.delete(ctx.adminActor!.telegramUserId.toString());
    await ctx.editMessageText("📋 <b>Menu Utama Admin HOME DIGITAL</b>", {
      parse_mode: "HTML",
      reply_markup: buildMainMenuKeyboard(),
    });
  });

  bot.callbackQuery("menu:dashboard_url", async (ctx) => {
    await ctx.answerCallbackQuery();
    const dashboardUrl = `${getEnv().APP_URL.replace(/\/+$/, "")}/admin`;
    await ctx.editMessageText(
      `🌐 <b>Dashboard Administrator HOME DIGITAL</b>\n\nBuka tautan berikut di browser Anda:\n<code>${escHtml(dashboardUrl)}</code>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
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
        ? "📦 <b>Generate Bulk Token</b> — Pilih jenis akses:"
        : "🔑 <b>Generate Token</b> — Pilih jenis akses:",
      { parse_mode: "HTML", reply_markup: kb }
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
      `Produk: <b>${escHtml(product.name)}</b>\nMode: ${mode === "bulk" ? "Bulk (5 token)" : "Satuan"}\n\nPilih jumlah slot per token:`,
      { parse_mode: "HTML", reply_markup: kb }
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
      `Produk: <b>${escHtml(draft.productName)}</b>\nSlot/Token: ${draft.slotCount}\n\nPilih masa berlaku token:`,
      { parse_mode: "HTML", reply_markup: kb }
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
      `⚠️ <b>Konfirmasi Penerbitan Token</b>\n\nProduk: ${escHtml(draft.productName)}\nJumlah Token: ${draft.quantity}\nSlot per Token: ${draft.slotCount}\nMasa Berlaku: ${draft.ttlHours} jam\n\nStok akan direservasi secara atomik.`,
      { parse_mode: "HTML", reply_markup: kb }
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
          .map((t, i) => `${i + 1}. <code>${escHtml(t.claimUrl)}</code>`)
          .join("\n");
        await ctx.editMessageText(
          `✅ <b>${tokens.length} Bulk Claim Token Berhasil Diterbitkan</b>\nRef: <code>${escHtml(paymentRef)}</code>\n\n${lines}\n\n⚠️ Link hanya ditampilkan sekali.`,
          { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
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
          `✅ <b>Claim Token Berhasil Diterbitkan</b>\n\nProduk: ${escHtml(created.productName)}\nSlot: ${created.slotCount}\nKedaluwarsa: ${escHtml(formatJakartaDateTime(created.expiresAt))}\nRef Pembayaran: <code>${escHtml(created.verifiedPaymentRef)}</code>\n\n🔑 <b>Token Klaim</b> (tap untuk salin):\n<code>${escHtml(created.rawToken)}</code>\n\n🔗 <b>Claim Link</b> (ditampilkan sekali):\n<code>${escHtml(created.claimUrl)}</code>`,
          { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
        );
      }
    } catch (err) {
      await ctx.editMessageText(
        `❌ Gagal menerbitkan token: ${escHtml(err instanceof Error ? err.message : "Error")}`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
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
        `• <b>${escHtml(p.name)}</b> (<code>${escHtml(p.code)}</code>)\n  Tersedia: <b>${p.stockStats.available}</b> | Reservasi: ${p.stockStats.reserved} | Terpakai: ${p.stockStats.claimed}`
    );
    await ctx.editMessageText(`📊 <b>Status Inventaris Stok</b>\n\n${lines.join("\n\n")}`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
    });
  });

  // 4. Tambah Stok (guided flow with Duplicate Stock Support, Multiline Preview, and 1-Ref Multi-Slot)
  function buildStockModeKeyboard(): InlineKeyboard {
    return new InlineKeyboard()
      .text("📋 Input Multiline (Banyak Baris)", "stk_mode:multiline")
      .row()
      .text("⚡ 1 Referensi + Jumlah Slot", "stk_mode:single")
      .row()
      .text("⬅️ Menu Utama", "menu:home");
  }

  bot.callbackQuery("menu:add_stock", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!hasPermission(ctx.adminActor!.permissions, "inventory:write")) {
      await ctx.reply("⛔ Role Anda tidak memiliki izin menambah stok.");
      return;
    }
    stockFlows.delete(ctx.adminActor!.telegramUserId.toString());
    const products = await listProducts(false);
    const kb = new InlineKeyboard();
    for (const p of products) {
      kb.text(`${p.name} (Stok: ${p.stockStats.available})`, `stk_prod:${p.id}`).row();
    }
    kb.text("⬅️ Menu Utama", "menu:home");
    await ctx.editMessageText("➕ <b>Tambah Stok</b> — Pilih produk tujuan:", {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  bot.callbackQuery(/^stk_prod:([0-9a-f-]+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const productId = ctx.match[1]!;
    const products = await listProducts(false);
    const product = products.find((p) => p.id === productId);
    if (!product) return;

    const userKey = ctx.adminActor!.telegramUserId.toString();
    stockFlows.set(userKey, {
      step: "CHOOSE_MODE",
      productId: product.id,
      productCode: product.code,
      productName: product.name,
    });

    await ctx.editMessageText(
      `➕ <b>Tambah Stok — ${escHtml(product.name)}</b>\nKode: <code>${escHtml(product.code)}</code>\n\nPilih cara tambah stok:\n• <b>Input Multiline:</b> tempel daftar stok. Setiap baris menjadi satu slot, termasuk baris yang sama.\n• <b>1 Referensi + Jumlah Slot:</b> ketik 1 referensi saja lalu pilih jumlah slot (5/10/50/100/custom).`,
      { parse_mode: "HTML", reply_markup: buildStockModeKeyboard() }
    );
  });

  bot.callbackQuery("stk_mode:multiline", async (ctx) => {
    await ctx.answerCallbackQuery();
    const userKey = ctx.adminActor!.telegramUserId.toString();
    const flow = stockFlows.get(userKey);
    if (!flow) return;

    flow.step = "WAIT_MULTILINE";
    await ctx.editMessageText(
      `📋 <b>Input Multiline — ${escHtml(flow.productName)}</b>\n\nKirim daftar stok (1 baris = 1 slot unik, mendukung format terstruktur <code>|</code>):\n<code>Email | Kode Aktivasi Resmi | Link atau teks panduan | Keterangan (opsional)</code>\n\nSpasi berlebih pada setiap kolom akan dibersihkan otomatis.\n⚠️ Jangan pernah mengirim password bersama, kode/secret 2FA, cookie sesi, atau OTP akun ChatGPT.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Batal", "menu:home"),
      }
    );
  });

  bot.callbackQuery("stk_mode:single", async (ctx) => {
    await ctx.answerCallbackQuery();
    const userKey = ctx.adminActor!.telegramUserId.toString();
    const flow = stockFlows.get(userKey);
    if (!flow) return;

    flow.step = "WAIT_SINGLE_REF";
    await ctx.editMessageText(
      `⚡ <b>1 Referensi + Jumlah Slot — ${escHtml(flow.productName)}</b>\n\nKirim 1 referensi hak akses (misal email workspace / kode sumber resmi):\n<code>referensi_atau_email</code>\natau:\n<code>referensi | payload_aktivasi_resmi</code>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Batal", "menu:home"),
      }
    );
  });

  bot.callbackQuery(/^stk_qty:(\d+|custom)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const userKey = ctx.adminActor!.telegramUserId.toString();
    const flow = stockFlows.get(userKey);
    if (!flow || !flow.singleReference) return;

    const val = ctx.match[1]!;
    if (val === "custom") {
      flow.step = "WAIT_CUSTOM_SLOTS";
      await ctx.editMessageText(
        `Masukkan angka jumlah slot individual yang sah (1–500) untuk referensi <code>${escHtml(flow.singleReference)}</code>:`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().text("⬅️ Batal", "menu:home"),
        }
      );
      return;
    }

    flow.slotCount = Number(val);
    flow.step = "CONFIRM_SINGLE";
    const kb = new InlineKeyboard()
      .text(`✅ Konfirmasi & Simpan ${flow.slotCount} Slot`, "stk_confirm:single")
      .row()
      .text("❌ Batal", "menu:home");

    await ctx.editMessageText(
      `👁 <b>Preview Penyimpanan Stok</b>\n\nProduk: <b>${escHtml(flow.productName)}</b>\nReferensi: <code>${escHtml(flow.singleReference)}</code>\nJumlah Slot Unik: <b>${flow.slotCount} slot</b>\n\nSetiap slot akan mendapatkan <code>slotCode</code> &amp; ID unik. Lanjutkan simpan?`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  });

  bot.callbackQuery("stk_confirm:multiline", async (ctx) => {
    const actor = ctx.adminActor!;
    const userKey = actor.telegramUserId.toString();
    const flow = stockFlows.get(userKey);
    if (flow?.step !== "CONFIRM_MULTILINE" || !flow.rawContent ||
        flow.previewMessageId !== ctx.callbackQuery.message?.message_id) {
      await ctx.answerCallbackQuery({ text: "Preview ini sudah tidak aktif. Gunakan preview terbaru." });
      return;
    }
    await ctx.answerCallbackQuery();
    stockFlows.delete(userKey);

    try {
      const committed = await commitInventoryImport(
        {
          productId: flow.productId,
          format: "MULTILINE",
          rawContent: flow.rawContent,
          defaultSourceReference: "TELEGRAM_MULTILINE",
          allowDuplicateLines: true,
        },
        { id: actor.adminId, label: `tg:${actor.email}`, type: AuditActorType.ADMIN_TELEGRAM }
      );
      await ctx.editMessageText(
        `✅ <b>${committed.importedCount} slot stok berhasil disimpan</b> ke <b>${escHtml(flow.productName)}</b>!\nBatch ID: <code>${escHtml(committed.batchId)}</code>${
          committed.skippedInvalidCount > 0
            ? `\nBaris dilewati (tidak valid): ${committed.skippedInvalidCount}`
            : ""
        }`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
    } catch (err) {
      await ctx.editMessageText(
        `❌ Gagal menyimpan stok: ${escHtml(err instanceof Error ? err.message : "Error")}`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
    }
  });

  bot.callbackQuery("stk_confirm:single", async (ctx) => {
    await ctx.answerCallbackQuery();
    const actor = ctx.adminActor!;
    const userKey = actor.telegramUserId.toString();
    const flow = stockFlows.get(userKey);
    if (!flow || !flow.singleReference || !flow.slotCount) return;
    stockFlows.delete(userKey);

    try {
      const added = await addManualInventorySlots(
        {
          productId: flow.productId,
          sourceReference: "TELEGRAM_MULTI_SLOT",
          entitlementCode: flow.singleReference,
          fulfillmentPayload: flow.singlePayload || flow.singleReference,
          slotCount: flow.slotCount,
          allowDuplicateReference: true,
        },
        { id: actor.adminId, label: `tg:${actor.email}`, type: AuditActorType.ADMIN_TELEGRAM }
      );
      await ctx.editMessageText(
        `✅ <b>${added.createdSlots.length} slot stok unik berhasil disimpan</b> ke <b>${escHtml(flow.productName)}</b>!\nReferensi: <code>${escHtml(flow.singleReference)}</code>\nBatch ID: <code>${escHtml(added.batch.id)}</code>`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
    } catch (err) {
      await ctx.editMessageText(
        `❌ Gagal menyimpan stok: ${escHtml(err instanceof Error ? err.message : "Error")}`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
    }
  });

  // 5. Cari Token
  bot.callbackQuery("menu:search_token", async (ctx) => {
    await ctx.answerCallbackQuery();
    pendingTextActions.set(ctx.adminActor!.telegramUserId.toString(), { type: "SEARCH_TOKEN" });
    await ctx.editMessageText(
      "🔍 Kirim <b>prefix token</b> atau <b>referensi pembayaran</b> yang ingin dicari:",
      {
        parse_mode: "HTML",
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
        `❌ Gagal membatalkan token: ${escHtml(err instanceof Error ? err.message : "Error")}`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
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
        `• <code>${escHtml(c.claimReference)}</code> — ${escHtml(c.claimToken.product.code)}\n  Status: <b>${escHtml(c.status)}</b> | ${escHtml(formatJakartaDateTime(c.claimedAt))}`
    );
    const kb = new InlineKeyboard();
    if (page > 1) kb.text("◀️ Prev", `menu:claims:${page - 1}`);
    if (page * 5 < data.total) kb.text("Next ▶️", `menu:claims:${page + 1}`);
    kb.row().text("⬅️ Menu Utama", "menu:home");
    await ctx.editMessageText(
      `🧾 <b>Riwayat Klaim (Hal ${page})</b>\n\n${lines.join("\n\n") || "Belum ada klaim."}`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  });

  // 8. Kelola Garansi
  bot.callbackQuery("menu:warranty", async (ctx) => {
    await ctx.answerCallbackQuery();
    const data = await listWarrantyReplacements({ page: 1, pageSize: 5 });
    const lines = data.items.map(
      (w) =>
        `• Klaim <code>${escHtml(w.originalClaim.claimReference)}</code> → Token <code>${escHtml(w.replacementToken.tokenPrefix)}...</code> (${escHtml(formatJakartaDateTime(w.createdAt))})`
    );
    await ctx.editMessageText(
      `🛡 <b>Riwayat Garansi Terbaru</b>\n\n${
        lines.join("\n") || "Belum ada penggantian garansi."
      }\n\nℹ️ Penerbitan penggantian garansi berisiko tinggi dilakukan melalui Dashboard Website untuk audit penuh.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // 9. Statistik
  bot.callbackQuery("menu:stats", async (ctx) => {
    await ctx.answerCallbackQuery();
    const { kpis } = await getDashboardOverview();
    await ctx.editMessageText(
      `📈 <b>Statistik HOME DIGITAL</b>\n\nStok Tersedia: <b>${kpis.stockAvailable}</b>\nStok Reservasi: <b>${kpis.stockReserved}</b>\nStok Terpakai: <b>${kpis.stockClaimed}</b>\nToken Aktif: <b>${kpis.tokensActive}</b>\nToken Kedaluwarsa: <b>${kpis.tokensExpired}</b>\nKlaim Berhasil: <b>${kpis.claimsSucceeded}</b>\nMenunggu Aktivasi: <b>${kpis.pendingActivations}</b>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // 10. System Status
  bot.callbackQuery("menu:health", async (ctx) => {
    await ctx.answerCallbackQuery();
    const health = await getSystemHealth();
    await ctx.editMessageText(
      `💚 <b>System Status</b>\n\nStatus: <b>${escHtml(health.status)}</b>\nDatabase: ${
        health.database.connected ? "Connected" : "DOWN"
      } (${health.database.latencyMs} ms)\nMemori: ${health.memoryMb} MB\nOutbox Pending: ${
        health.outbox.pendingNotifications
      }\nOutbox Failed: ${health.outbox.failedNotifications}`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("⬅️ Menu Utama", "menu:home"),
      }
    );
  });

  // Text handler for Guided Add Stock flows & Search Token
  bot.on("message:text", async (ctx) => {
    const actor = ctx.adminActor!;
    const userKey = actor.telegramUserId.toString();
    const text = ctx.message.text.trim();

    // 1. Check active guided stock flow first
    const stockFlow = stockFlows.get(userKey);
    if (stockFlow) {
      if (stockFlow.step === "WAIT_MULTILINE" || stockFlow.step === "CONFIRM_MULTILINE") {
        stockFlow.step = "WAIT_MULTILINE";
        delete stockFlow.rawContent;
        delete stockFlow.previewMessageId;
        try {
          const preview = await previewInventoryImport({
            productId: stockFlow.productId,
            format: "MULTILINE",
            rawContent: text,
            defaultSourceReference: "TELEGRAM_MULTILINE",
            allowDuplicateLines: true,
          });

          const invalidSample = preview.rows
            .filter((r) => !r.valid)
            .slice(0, 3)
            .map((r) => `• Baris ${r.lineNumber}: ${escHtml(r.errors.join("; "))}`)
            .join("\n");

          const kb = new InlineKeyboard();
          if (preview.summary.validCount > 0) {
            kb.text(
              `✅ Konfirmasi & Simpan ${preview.summary.validCount} Slot`,
              "stk_confirm:multiline"
            ).row();
          }
          kb.text("❌ Batal", "menu:home");

          const message = await ctx.reply(
            `👁 <b>Preview Import Stok — ${escHtml(stockFlow.productName)}</b>\n\nTotal Baris: <b>${preview.summary.totalLines}</b>\nValid (akan disimpan): <b>${preview.summary.validCount} slot</b>\nTidak Valid / Ditolak: <b>${preview.summary.invalidCount}</b>\nBaris Identik (in-batch / DB): ${preview.summary.duplicateInBatchCount} / ${preview.summary.duplicateInDbCount}${
              invalidSample ? `\n\n⚠️ Contoh error:\n${invalidSample}` : ""
            }\n\nUntuk merevisi, langsung kirim ulang daftar lengkap untuk produk ini.`,
            { parse_mode: "HTML", reply_markup: kb }
          );
          if (preview.summary.validCount > 0) {
            stockFlow.rawContent = text;
            stockFlow.previewMessageId = message.message_id;
            stockFlow.step = "CONFIRM_MULTILINE";
          }
        } catch (err) {
          await ctx.reply(
            `❌ Gagal membuat preview: ${escHtml(err instanceof Error ? err.message : "Error")}\nKirim ulang daftar untuk produk ini.`,
            { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("❌ Batal", "menu:home") }
          );
        }
        return;
      }

      if (stockFlow.step === "WAIT_SINGLE_REF") {
        const parts = text.split("|").map((p) => p.trim());
        const ref = parts[0] || "";
        const payload = parts[1] || ref;
        if (ref.length < 3) {
          await ctx.reply("❌ Referensi minimal 3 karakter. Silakan kirim ulang.");
          return;
        }
        stockFlow.singleReference = ref;
        stockFlow.singlePayload = payload;
        stockFlow.step = "CHOOSE_SLOT_COUNT";

        const kb = new InlineKeyboard()
          .text("5 Slot", "stk_qty:5")
          .text("10 Slot", "stk_qty:10")
          .row()
          .text("50 Slot", "stk_qty:50")
          .text("100 Slot", "stk_qty:100")
          .row()
          .text("✏️ Jumlah Lain (1-500)", "stk_qty:custom")
          .row()
          .text("⬅️ Batal", "menu:home");

        await ctx.reply(
          `Referensi: <code>${escHtml(ref)}</code>\nProduk: <b>${escHtml(stockFlow.productName)}</b>\n\nPilih jumlah slot individual yang akan dibuat:`,
          { parse_mode: "HTML", reply_markup: kb }
        );
        return;
      }

      if (stockFlow.step === "WAIT_CUSTOM_SLOTS") {
        const qty = Number(text);
        if (!Number.isInteger(qty) || qty < 1 || qty > 500) {
          await ctx.reply("❌ Masukkan angka bulat antara 1 sampai 500.");
          return;
        }
        stockFlow.slotCount = qty;
        stockFlow.step = "CONFIRM_SINGLE";
        const kb = new InlineKeyboard()
          .text(`✅ Konfirmasi & Simpan ${qty} Slot`, "stk_confirm:single")
          .row()
          .text("❌ Batal", "menu:home");

        await ctx.reply(
          `👁 <b>Preview Penyimpanan Stok</b>\n\nProduk: <b>${escHtml(stockFlow.productName)}</b>\nReferensi: <code>${escHtml(stockFlow.singleReference)}</code>\nJumlah Slot Unik: <b>${qty} slot</b>\n\nLanjutkan simpan?`,
          { parse_mode: "HTML", reply_markup: kb }
        );
        return;
      }
    }

    // 2. Check pending search token action
    const pending = pendingTextActions.get(userKey);
    if (!pending) return;
    pendingTextActions.delete(userKey);

    if (pending.type === "SEARCH_TOKEN") {
      const results = await listClaimTokens({ search: text, page: 1, pageSize: 5 });
      const lines = results.items.map(
        (t) =>
          `• <code>${escHtml(t.tokenPrefix)}...</code> | ${escHtml(t.status)} | Ref: ${escHtml(t.verifiedPaymentRef)} | Exp: ${escHtml(formatJakartaDateTime(t.expiresAt))}`
      );
      await ctx.reply(
        `🔍 <b>Hasil Pencarian "${escHtml(text)}"</b>\n\n${lines.join("\n") || "Tidak ditemukan."}`,
        { parse_mode: "HTML", reply_markup: buildMainMenuKeyboard() }
      );
    }
  });

  bot.catch((err) => {
    logger.error("Telegram bot runtime error", { error: err.message });
  });

  return bot;
}
