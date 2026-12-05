import crypto from "node:crypto";
import argon2 from "argon2";
import * as OTPAuth from "otpauth";
import { getEnv } from "@home-digital/config";

// ============================================================================
// 1. Password Hashing (Argon2id)
// ============================================================================

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456, // 19 MiB (OWASP recommended minimum)
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// ============================================================================
// 2. Cryptographically Secure Tokens
// ============================================================================

export interface GeneratedToken {
  rawToken: string;
  tokenHash: string;
  tokenPrefix: string;
}

// Crockford Base32 excludes I, L, O and U. Each symbol contributes five bits.
const CLAIM_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CLAIM_CODE_PATTERN = /^HD[0-9A-HJKMNP-TV-Z]{28}$/;

export function normalizeClaimToken(input: string): string {
  const trimmed = input.trim();
  const compact = trimmed.toUpperCase().replace(/[\s-]/g, "");
  if (!CLAIM_CODE_PATTERN.test(compact)) return trimmed;
  return `HD-${compact.slice(2).match(/.{4}/g)!.join("-")}`;
}

export function generateClaimToken(): GeneratedToken {
  const randomPart = Array.from(crypto.randomBytes(28), (byte) => CLAIM_ALPHABET[byte & 31]).join("");
  const rawToken = normalizeClaimToken(`HD${randomPart}`);
  const tokenHash = sha256Hex(rawToken);
  // The list and CSV expose at most two random symbols, leaving 130 bits secret.
  const tokenPrefix = rawToken.slice(0, 5);
  return { rawToken, tokenHash, tokenPrefix };
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
  };
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ============================================================================
// 3. Authenticated Encryption at Rest (AES-256-GCM)
// ============================================================================

function getEncryptionKeyBuffer(): Buffer {
  const hex = getEnv().ENCRYPTION_KEY_HEX;
  const buf = Buffer.from(hex, "hex");
  if (buf.length !== 32) {
    throw new Error("ENCRYPTION_KEY_HEX must decode to exactly 32 bytes for AES-256-GCM");
  }
  return buf;
}

export function encryptSensitive(plaintext: string): string {
  const key = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12); // 96-bit nonce for GCM
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
  return `v1:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSensitive(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted payload format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKeyBuffer();
  const iv = Buffer.from(ivB64!, "base64");
  const authTag = Buffer.from(tagB64!, "base64");
  const encrypted = Buffer.from(dataB64!, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

// ============================================================================
// 4. Signed Customer Claim Receipt Cookie (HMAC-SHA256)
// ============================================================================

export interface ClaimReceiptPayload {
  claimId: string;
  tokenHash: string;
  exp: number;
}

export function signClaimReceipt(claimId: string, tokenHash: string, ttlSeconds = 86400 * 7): string {
  const payload: ClaimReceiptPayload = {
    claimId,
    tokenHash,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getEnv().RECEIPT_SECRET)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyClaimReceipt(cookieValue: string): ClaimReceiptPayload | null {
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac("sha256", getEnv().RECEIPT_SECRET)
    .update(encoded)
    .digest("base64url");
  if (!timingSafeEqualStr(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as ClaimReceiptPayload;
    if (!parsed.claimId || !parsed.tokenHash || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ============================================================================
// 5. TOTP Two-Factor Authentication (RFC 6238)
// ============================================================================

export function generateTotpSecret(adminEmail: string): { secretBase32: string; otpauthUri: string } {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: "HOME DIGITAL Claim Center",
    label: adminEmail,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret,
  });
  return {
    secretBase32: secret.base32,
    otpauthUri: totp.toString(),
  };
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  const sanitized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(sanitized)) return false;
  const totp = new OTPAuth.TOTP({
    issuer: "HOME DIGITAL Claim Center",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  const delta = totp.validate({ token: sanitized, window: 1 });
  return delta !== null;
}

// ============================================================================
// 6. Prohibited Credential Pattern Guard (Compliance Enforcement)
// ============================================================================

const PROHIBITED_PATTERNS = [
  /password\s*[:=]/i,
  /passwd\s*[:=]/i,
  /session[-_]?token\s*[:=]/i,
  /__Secure-next-auth\.session-token/i,
  /otp\s*[:=]\s*\d{4,8}/i,
  /otpauth:\/\/totp\//i,
  /(?:2fa|totp)[-_ ]?(?:secret|code|key)\s*[:=]/i,
];

/**
 * Ensures inventory fulfillment payloads do not contain prohibited shared
 * ChatGPT passwords, 2FA/TOTP secrets, session cookies, or OTPs.
 */
export function assertAuthorizedFulfillmentPayload(payload: string): void {
  for (const pattern of PROHIBITED_PATTERNS) {
    if (pattern.test(payload)) {
      throw new Error(
        "Ditolak oleh kebijakan kepatuhan: password bersama, kode/secret 2FA, session cookie, dan OTP akun ChatGPT tidak boleh disimpan atau didistribusikan. Gunakan referensi/sandi aktivasi dan link buat kode yang tersedia."
      );
    }
  }
}

// ============================================================================
// 7. Security Headers Helper
// ============================================================================

export function getSecurityHeaders(isClaimRoute = false): Record<string, string> {
  return {
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
    ...(isClaimRoute ? { "Cache-Control": "no-store, no-cache, must-revalidate, private" } : {}),
  };
}
