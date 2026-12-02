import { describe, it, expect } from "vitest";
import {
  hashPassword,
  verifyPassword,
  generateClaimToken,
  normalizeClaimToken,
  encryptSensitive,
  decryptSensitive,
  signClaimReceipt,
  verifyClaimReceipt,
  generateTotpSecret,
  verifyTotpCode,
  assertAuthorizedFulfillmentPayload,
  sha256Hex,
} from "@home-digital/security";
import { redactSensitive, hasPermission, ROLE_PERMISSIONS } from "@home-digital/config";
import * as OTPAuth from "otpauth";

describe("Security Primitives & Compliance Guards", () => {
  it("hashes and verifies passwords with Argon2id", async () => {
    const hash = await hashPassword("StrongPass!2026");
    expect(hash).toContain("$argon2id$");
    expect(await verifyPassword(hash, "StrongPass!2026")).toBe(true);
    expect(await verifyPassword(hash, "WrongPassword")).toBe(false);
  });

  it("generates CSPRNG claim tokens with >= 128-bit entropy and stores SHA-256 hash", () => {
    const t1 = generateClaimToken();
    const t2 = generateClaimToken();
    expect(t1.rawToken).toMatch(/^HD(?:-[0-9A-HJKMNP-TV-Z]{4}){7}$/);
    expect(normalizeClaimToken(t1.rawToken.toLowerCase().replaceAll("-", " "))).toBe(t1.rawToken);
    expect(normalizeClaimToken(t1.rawToken.replaceAll("-", ""))).toBe(t1.rawToken);
    expect(normalizeClaimToken(" hd_clm_MiXeD_case ")).toBe("hd_clm_MiXeD_case");
    expect(t1.rawToken).not.toBe(t2.rawToken);
    expect(t1.tokenHash).toBe(sha256Hex(t1.rawToken));
    expect(t1.tokenHash).toHaveLength(64);
  });

  it("encrypts and decrypts sensitive payloads with AES-256-GCM authenticated encryption", () => {
    const original = "https://official.example/invite/seat-999";
    const encrypted = encryptSensitive(original);
    expect(encrypted).not.toContain(original);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptSensitive(encrypted)).toBe(original);

    // Tampered ciphertext must fail authentication tag verification
    const tampered = encrypted.slice(0, -2) + "AA";
    expect(() => decryptSensitive(tampered)).toThrow();
  });

  it("signs and verifies customer claim receipt cookies", () => {
    const tokenHash = sha256Hex("hd_clm_dummy");
    const cookie = signClaimReceipt("claim-uuid-1", tokenHash, 3600);
    const verified = verifyClaimReceipt(cookie);
    expect(verified).not.toBeNull();
    expect(verified?.claimId).toBe("claim-uuid-1");
    expect(verified?.tokenHash).toBe(tokenHash);
    expect(verifyClaimReceipt(cookie + "tamper")).toBeNull();
  });

  it("generates and validates RFC 6238 TOTP 2FA codes", () => {
    const { secretBase32, otpauthUri } = generateTotpSecret("admin@homedigital.local");
    expect(otpauthUri).toContain("otpauth://totp/");
    const totp = new OTPAuth.TOTP({
      secret: OTPAuth.Secret.fromBase32(secretBase32),
      digits: 6,
      period: 30,
    });
    const code = totp.generate();
    expect(verifyTotpCode(secretBase32, code)).toBe(true);
    expect(verifyTotpCode(secretBase32, "000000")).toBe(false);
  });

  it("rejects prohibited shared passwords, session cookies, and OTPs in inventory payloads", () => {
    expect(() =>
      assertAuthorizedFulfillmentPayload("https://official.example/redeem/VCH-12345")
    ).not.toThrow();
    expect(() => assertAuthorizedFulfillmentPayload("email: a@b.com password: secret123")).toThrow();
    expect(() =>
      assertAuthorizedFulfillmentPayload("__Secure-next-auth.session-token=eyJhbGciOi...")
    ).toThrow();
    expect(() => assertAuthorizedFulfillmentPayload("OTP: 482910")).toThrow();
  });

  it("redacts sensitive fields and claim tokens from structured logs", () => {
    const redacted = redactSensitive({
      password: "plain-password",
      token: "hd_clm_supersecrettoken",
      nested: { rawToken: "hd_clm_1234567890", safeField: "ok" },
    });
    expect(redacted.password).toBe("[REDACTED]");
    expect(redacted.token).toBe("[REDACTED]");
    expect(redacted.nested.rawToken).toBe("[REDACTED]");
    expect(redacted.nested.safeField).toBe("ok");
  });

  it("enforces RBAC role permissions accurately", () => {
    expect(hasPermission(ROLE_PERMISSIONS.SUPER_ADMIN, "admins:write")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.AUDITOR, "admins:write")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.AUDITOR, "audit:read")).toBe(true);
    expect(hasPermission(ROLE_PERMISSIONS.SUPPORT_ADMIN, "tokens:revoke")).toBe(false);
  });
});
