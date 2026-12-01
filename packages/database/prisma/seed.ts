import "dotenv/config";
import { ActivationMode } from "@prisma/client";
import { prisma } from "../src/index.js";
import { ROLE_PERMISSIONS } from "@home-digital/config";
import { hashPassword } from "@home-digital/security";

async function main() {
  console.log("Seeding HOME DIGITAL — ChatGPT Claim Center database...");

  // 1. Seed Admin Roles
  const roleDefinitions = [
    {
      code: "SUPER_ADMIN",
      name: "Super Administrator",
      description: "Full access to all system modules, security settings, and admin management.",
      permissions: [...ROLE_PERMISSIONS.SUPER_ADMIN],
    },
    {
      code: "OPERATIONS_ADMIN",
      name: "Operations Administrator",
      description: "Manage inventory, tokens, reservations, activations, and warranty replacements.",
      permissions: [...ROLE_PERMISSIONS.OPERATIONS_ADMIN],
    },
    {
      code: "SUPPORT_ADMIN",
      name: "Support Administrator",
      description: "Generate tokens, view inventory/claims, and assist customer activations.",
      permissions: [...ROLE_PERMISSIONS.SUPPORT_ADMIN],
    },
    {
      code: "AUDITOR",
      name: "Compliance Auditor",
      description: "Read-only access to dashboards, claims, inventory, and audit logs.",
      permissions: [...ROLE_PERMISSIONS.AUDITOR],
    },
  ];

  for (const r of roleDefinitions) {
    await prisma.adminRole.upsert({
      where: { code: r.code },
      update: { name: r.name, description: r.description, permissions: r.permissions },
      create: r,
    });
  }

  const superAdminRole = await prisma.adminRole.findUniqueOrThrow({
    where: { code: "SUPER_ADMIN" },
  });

  // 2. Seed Initial Super Admin
  const adminEmail = process.env.SEED_ADMIN_EMAIL || "admin@homedigital.local";
  const adminName = process.env.SEED_ADMIN_NAME || "HOME DIGITAL Super Admin";
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || "ChangeMe!StrongAdmin2026";

  if (process.env.NODE_ENV === "production") {
    if (
      adminEmail.toLowerCase() === "admin@homedigital.local" ||
      adminPassword === "ChangeMe!StrongAdmin2026" ||
      adminPassword.length < 14
    ) {
      throw new Error(
        "SECURITY BLOCK: Default admin email or weak/default seed password cannot be used in production."
      );
    }
  }

  const passwordHash = await hashPassword(adminPassword);

  const superAdmin = await prisma.adminUser.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      name: adminName,
      passwordHash,
      roleId: superAdminRole.id,
      isActive: true,
    },
  });

  // 3. Seed Authorized ChatGPT Entitlement Products
  const products = [
    {
      code: "CHATGPT-TEAM-SEAT-1M",
      name: "ChatGPT Team Authorized Seat (1 Month)",
      description:
        "Hak akses individual resmi melalui undangan workspace ChatGPT Team oleh admin HOME DIGITAL setelah pembayaran terverifikasi.",
      activationMode: ActivationMode.ADMIN_ASSISTED,
      activationInstructions:
        "1. Masukkan email pribadi Anda yang terdaftar di OpenAI/ChatGPT saat melakukan klaim.\n2. Status klaim akan tercatat sebagai PENDING_ACTIVATION.\n3. Admin HOME DIGITAL akan mengirimkan undangan resmi workspace ke email Anda.\n4. Terima undangan dari email resmi OpenAI untuk mulai menggunakan akses Anda.",
      warrantyDays: 30,
      maxSlotsPerToken: 5,
      lowStockThreshold: 5,
      isActive: true,
    },
    {
      code: "CHATGPT-VOUCHER-OFFICIAL",
      name: "ChatGPT Official Redemption Voucher",
      description:
        "Kode/tautan penukaran hak akses ChatGPT individual yang sah dan dapat diklaim langsung secara mandiri.",
      activationMode: ActivationMode.SELF_SERVICE,
      activationInstructions:
        "1. Salin kode/tautan penukaran resmi yang ditampilkan pada halaman bukti klaim Anda.\n2. Buka halaman penukaran resmi yang tertera dan masuk menggunakan akun pribadi Anda sendiri.\n3. Simpan bukti klaim untuk keperluan dukungan garansi apabila dibutuhkan.",
      warrantyDays: 30,
      maxSlotsPerToken: 3,
      lowStockThreshold: 5,
      isActive: true,
    },
  ];

  for (const p of products) {
    await prisma.product.upsert({
      where: { code: p.code },
      update: {},
      create: p,
    });
  }

  // 4. Seed Default System Settings
  const defaultSettings = [
    {
      key: "brand.name",
      value: "HOME DIGITAL — ChatGPT Claim Center",
      description: "Display name for admin dashboard and customer claim portal.",
    },
    {
      key: "claim.default_ttl_hours",
      value: "24",
      description: "Default claim token expiration window in hours.",
    },
    {
      key: "inventory.low_stock_threshold",
      value: "5",
      description: "Minimum available slots before triggering low-stock Telegram alert.",
    },
    {
      key: "inventory.expiring_soon_days",
      value: "7",
      description: "Days ahead to warn administrators about expiring inventory slots.",
    },
    {
      key: "warranty.max_replacements_per_claim",
      value: "1",
      description: "Maximum authorized warranty replacements allowed per claim transaction.",
    },
    {
      key: "notifications.telegram_enabled",
      value: "true",
      description: "Enable enqueueing Telegram notifications in the transactional outbox.",
    },
  ];

  for (const s of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }

  // 5. Optional Telegram Admin whitelist link if configured in env
  const whitelistRaw = process.env.TELEGRAM_ADMIN_WHITELIST || "";
  const firstId = whitelistRaw
    .split(",")
    .map((x) => x.trim())
    .find((x) => /^\d+$/.test(x));
  if (firstId) {
    await prisma.telegramAdmin.upsert({
      where: { telegramUserId: BigInt(firstId) },
      update: {},
      create: {
        telegramUserId: BigInt(firstId),
        adminUserId: superAdmin.id,
        displayLabel: "Primary Super Admin",
        isActive: true,
      },
    });
  }

  console.log(`Seed complete. Super Admin: ${superAdmin.email}`);
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
