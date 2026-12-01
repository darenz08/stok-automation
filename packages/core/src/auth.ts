import { prisma, AuditActorType } from "@home-digital/database";
import { getEnv, Permission, hasPermission } from "@home-digital/config";
import {
  verifyPassword,
  hashPassword,
  generateSessionToken,
  generateCsrfToken,
  sha256Hex,
  decryptSensitive,
  encryptSensitive,
  generateTotpSecret,
  verifyTotpCode,
} from "@home-digital/security";
import { AppError } from "./errors.js";
import { recordAuditLog } from "./audit.js";
import { enqueueNotification } from "./notification.js";

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
  totpEnabled: boolean;
  sessionId: string;
  csrfToken: string;
}

export function assertAdminPermission(admin: AuthenticatedAdmin, permission: Permission): void {
  if (!hasPermission(admin.permissions, permission)) {
    throw new AppError(
      "FORBIDDEN",
      `Anda tidak memiliki izin (${permission}) untuk tindakan ini.`,
      403
    );
  }
}

export async function loginAdmin(input: {
  email: string;
  password: string;
  totpCode?: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<
  | { requiresTotp: true }
  | {
      requiresTotp: false;
      rawSessionToken: string;
      csrfToken: string;
      expiresAt: Date;
      admin: Omit<AuthenticatedAdmin, "sessionId" | "csrfToken">;
    }
> {
  const env = getEnv();
  const normalizedEmail = input.email.trim().toLowerCase();

  // Production guard: default development admin account cannot be used in production
  if (env.NODE_ENV === "production" && normalizedEmail === "admin@homedigital.local") {
    throw new AppError(
      "DEFAULT_ADMIN_BLOCKED",
      "Akun administrator default tidak diizinkan pada lingkungan production.",
      403
    );
  }

  const admin = await prisma.adminUser.findUnique({
    where: { email: normalizedEmail },
    include: { role: true },
  });

  if (!admin || !admin.isActive) {
    throw new AppError("INVALID_CREDENTIALS", "Email atau password tidak valid.", 401);
  }

  // Brute-force lockout check
  if (admin.lockedUntil && admin.lockedUntil > new Date()) {
    throw new AppError(
      "ACCOUNT_LOCKED",
      "Akun terkunci sementara karena terlalu banyak percobaan login gagal. Coba lagi nanti.",
      423
    );
  }

  const passwordValid = await verifyPassword(admin.passwordHash, input.password);
  if (!passwordValid) {
    const attempts = admin.failedLoginAttempts + 1;
    const shouldLock = attempts >= env.ADMIN_LOCKOUT_MAX_ATTEMPTS;
    const lockedUntil = shouldLock
      ? new Date(Date.now() + env.ADMIN_LOCKOUT_MINUTES * 60 * 1000)
      : null;

    await prisma.adminUser.update({
      where: { id: admin.id },
      data: { failedLoginAttempts: attempts, lockedUntil },
    });

    await recordAuditLog({
      actorType: AuditActorType.ADMIN_WEB,
      actorId: admin.id,
      actorLabel: admin.email,
      action: shouldLock ? "ADMIN_LOGIN_LOCKED" : "ADMIN_LOGIN_FAILED",
      entityType: "AdminUser",
      entityId: admin.id,
      ipAddress: input.ipAddress,
      metadata: { attempts, locked: shouldLock },
    });

    if (shouldLock) {
      await enqueueNotification({
        dedupeKey: `suspicious-lockout-${admin.id}-${Date.now()}`,
        eventType: "SUSPICIOUS_ADMIN_ACTIVITY",
        title: "Peringatan Keamanan: Akun Admin Terkunci",
        body: `Akun admin ${admin.email} terkunci setelah ${attempts} percobaan login gagal dari IP ${input.ipAddress ?? "unknown"}.`,
      });
    }

    throw new AppError("INVALID_CREDENTIALS", "Email atau password tidak valid.", 401);
  }

  // TOTP 2FA verification if enabled
  if (admin.totpEnabled && admin.totpSecretEncrypted) {
    if (!input.totpCode) {
      return { requiresTotp: true };
    }
    const secretBase32 = decryptSensitive(admin.totpSecretEncrypted);
    const validTotp = verifyTotpCode(secretBase32, input.totpCode);
    if (!validTotp) {
      await recordAuditLog({
        actorType: AuditActorType.ADMIN_WEB,
        actorId: admin.id,
        actorLabel: admin.email,
        action: "ADMIN_2FA_FAILED",
        entityType: "AdminUser",
        entityId: admin.id,
        ipAddress: input.ipAddress,
      });
      throw new AppError("INVALID_TOTP", "Kode 2FA tidak valid atau kedaluwarsa.", 401);
    }
  }

  // Issue session
  const { rawToken, tokenHash } = generateSessionToken();
  const csrfToken = generateCsrfToken();
  const expiresAt = new Date(Date.now() + env.ADMIN_SESSION_TTL_HOURS * 3600 * 1000);

  await prisma.$transaction([
    prisma.adminUser.update({
      where: { id: admin.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        lastLoginIp: input.ipAddress ?? null,
      },
    }),
    prisma.adminSession.create({
      data: {
        adminUserId: admin.id,
        sessionTokenHash: tokenHash,
        csrfToken,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent?.slice(0, 380) ?? null,
        expiresAt,
      },
    }),
  ]);

  await recordAuditLog({
    actorType: AuditActorType.ADMIN_WEB,
    actorId: admin.id,
    actorLabel: admin.email,
    action: "ADMIN_LOGIN_SUCCESS",
    entityType: "AdminUser",
    entityId: admin.id,
    ipAddress: input.ipAddress,
  });

  return {
    requiresTotp: false,
    rawSessionToken: rawToken,
    csrfToken,
    expiresAt,
    admin: {
      id: admin.id,
      email: admin.email,
      name: admin.name,
      roleCode: admin.role.code,
      roleName: admin.role.name,
      permissions: admin.role.permissions,
      totpEnabled: admin.totpEnabled,
    },
  };
}

export async function validateAdminSession(rawToken: string | undefined): Promise<AuthenticatedAdmin | null> {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const session = await prisma.adminSession.findUnique({
    where: { sessionTokenHash: tokenHash },
    include: {
      adminUser: {
        include: { role: true },
      },
    },
  });

  if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.adminUser.isActive) {
    return null;
  }

  return {
    id: session.adminUser.id,
    email: session.adminUser.email,
    name: session.adminUser.name,
    roleCode: session.adminUser.role.code,
    roleName: session.adminUser.role.name,
    permissions: session.adminUser.role.permissions,
    totpEnabled: session.adminUser.totpEnabled,
    sessionId: session.id,
    csrfToken: session.csrfToken,
  };
}

export async function logoutAdminSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = sha256Hex(rawToken);
  await prisma.adminSession.updateMany({
    where: { sessionTokenHash: tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessionsForAdmin(adminUserId: string, actor: AuthenticatedAdmin): Promise<number> {
  const res = await prisma.adminSession.updateMany({
    where: { adminUserId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await recordAuditLog({
    actorType: AuditActorType.ADMIN_WEB,
    actorId: actor.id,
    actorLabel: actor.email,
    action: "ADMIN_SESSIONS_REVOKED",
    entityType: "AdminUser",
    entityId: adminUserId,
    metadata: { revokedCount: res.count },
  });
  return res.count;
}

export async function beginTotpSetup(admin: AuthenticatedAdmin) {
  const { secretBase32, otpauthUri } = generateTotpSecret(admin.email);
  const encrypted = encryptSensitive(secretBase32);
  await prisma.adminUser.update({
    where: { id: admin.id },
    data: { totpSecretEncrypted: encrypted, totpEnabled: false },
  });
  return { secretBase32, otpauthUri };
}

export async function confirmTotpEnable(admin: AuthenticatedAdmin, code: string) {
  const user = await prisma.adminUser.findUniqueOrThrow({ where: { id: admin.id } });
  if (!user.totpSecretEncrypted) {
    throw new AppError("TOTP_NOT_INITIALIZED", "Inisialisasi 2FA belum dimulai.", 400);
  }
  const secretBase32 = decryptSensitive(user.totpSecretEncrypted);
  if (!verifyTotpCode(secretBase32, code)) {
    throw new AppError("INVALID_TOTP", "Kode 2FA tidak cocok.", 400);
  }
  await prisma.adminUser.update({
    where: { id: admin.id },
    data: { totpEnabled: true },
  });
  await recordAuditLog({
    actorType: AuditActorType.ADMIN_WEB,
    actorId: admin.id,
    actorLabel: admin.email,
    action: "ADMIN_2FA_ENABLED",
    entityType: "AdminUser",
    entityId: admin.id,
  });
}

export async function createAdminUser(
  input: { email: string; name: string; password: string; roleCode: string },
  actor: AuthenticatedAdmin
) {
  assertAdminPermission(actor, "admins:write");
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await prisma.adminUser.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new AppError("DUPLICATE_ADMIN", "Email administrator sudah terdaftar.", 409);
  }
  const role = await prisma.adminRole.findUnique({ where: { code: input.roleCode } });
  if (!role) {
    throw new AppError("INVALID_ROLE", "Role administrator tidak ditemukan.", 400);
  }
  const passwordHash = await hashPassword(input.password);
  const created = await prisma.adminUser.create({
    data: {
      email: normalizedEmail,
      name: input.name,
      passwordHash,
      roleId: role.id,
      isActive: true,
    },
    include: { role: true },
  });
  await recordAuditLog({
    actorType: AuditActorType.ADMIN_WEB,
    actorId: actor.id,
    actorLabel: actor.email,
    action: "ADMIN_USER_CREATED",
    entityType: "AdminUser",
    entityId: created.id,
    metadata: { email: created.email, roleCode: role.code },
  });
  return {
    id: created.id,
    email: created.email,
    name: created.name,
    roleCode: created.role.code,
    roleName: created.role.name,
    isActive: created.isActive,
    totpEnabled: created.totpEnabled,
    createdAt: created.createdAt,
  };
}

export async function resolveTelegramAdmin(telegramUserId: bigint) {
  const tgAdmin = await prisma.telegramAdmin.findUnique({
    where: { telegramUserId },
    include: {
      adminUser: {
        include: { role: true },
      },
    },
  });

  if (!tgAdmin || !tgAdmin.isActive || !tgAdmin.adminUser.isActive) {
    return null;
  }

  await prisma.telegramAdmin.update({
    where: { id: tgAdmin.id },
    data: { lastActivityAt: new Date() },
  });

  return {
    telegramAdminId: tgAdmin.id,
    telegramUserId: tgAdmin.telegramUserId,
    displayLabel: tgAdmin.displayLabel,
    adminId: tgAdmin.adminUser.id,
    email: tgAdmin.adminUser.email,
    name: tgAdmin.adminUser.name,
    roleCode: tgAdmin.adminUser.role.code,
    permissions: tgAdmin.adminUser.role.permissions,
  };
}
