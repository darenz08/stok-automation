import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import * as OTPAuth from "otpauth";

const RUN_ID = crypto.randomBytes(3).toString("hex").toUpperCase();
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || "ops.staging@homedigital.id";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "StagingSuperAdmin!2026";

async function loginAsAdmin(page: any, email = ADMIN_EMAIL, password = ADMIN_PASSWORD, totp?: string) {
  await page.goto("/admin/login");
  await page.fill("#admin-email", email);
  await page.fill("#admin-password", password);
  await page.click('button[type="submit"]');
  if (totp) {
    await expect(page.locator("#admin-totp")).toBeVisible();
    await page.fill("#admin-totp", totp);
    await page.click('button[type="submit"]');
  }
  await expect(page).toHaveURL(/\/admin$/);
}

test.describe("HOME DIGITAL — Full Production-Grade E2E Verification", () => {
  test("1. Customer portal, invalid token, unauthenticated admin redirect, API auth & CSRF guards", async ({
    page,
    request,
  }) => {
    // Customer landing page (desktop)
    await page.goto("/");
    await expect(page.getByText("HOME DIGITAL", { exact: true })).toBeVisible();
    await expect(page.getByText("Klaim Akses ChatGPT Anda")).toBeVisible();
    await expect(page.getByText("bukan merupakan situs resmi OpenAI", { exact: false })).toBeVisible();
    await expect(page.getByText("Administrator Management")).toHaveCount(0);

    // Default development admin account must be blocked in production mode
    const defaultAdminLogin = await request.post("/api/auth/login", {
      data: { email: "admin@homedigital.local", password: "ChangeMe!StrongAdmin2026" },
    });
    expect(defaultAdminLogin.status()).toBe(403);

    // Invalid claim token
    await page.goto("/claim/hd_clm_invalid_token_1234567890abcdef");
    await expect(page.getByText("Token Klaim Tidak Valid")).toBeVisible();

    // Unauthenticated admin access redirected to /admin/login
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);

    // Unauthorized API endpoints return 401
    expect((await request.get("/api/admin/overview")).status()).toBe(401);
    expect((await request.get("/api/admin/inventory")).status()).toBe(401);
    expect((await request.get("/api/admin/claims/export")).status()).toBe(401);

    // Mobile viewport responsive check
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await expect(page.locator("#claim-token-input")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    expect(overflow).toBe(false);
  });

  test("2. Admin login, manual stock, bulk import (5, 10, 100 slots), token generation, separate customer browser claim, refresh safety, concurrent claim, revoke, out-of-stock, and warranty replacement", async ({
    browser,
  }) => {
    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminContext.newPage();

    await loginAsAdmin(adminPage);
    await expect(adminPage.getByText("Stok Tersedia")).toBeVisible();

    // Verify CSRF protection on authenticated POST without x-csrf-token
    const csrfAttempt = await adminContext.request.post("/api/admin/products", {
      data: { code: "NO-CSRF" },
    });
    expect(csrfAttempt.status()).toBe(403);

    // Create dedicated E2E product via UI
    await adminPage.getByRole("button", { name: "Product Configuration" }).click();
    const productCode = `E2E-VCH-${RUN_ID}`;
    const productName = `E2E ChatGPT Voucher ${RUN_ID}`;
    await adminPage.fill('input[placeholder*="Kode Produk"]', productCode);
    await adminPage.fill('input[placeholder="Nama Produk"]', productName);
    await adminPage.selectOption("select", "SELF_SERVICE");
    await adminPage.getByRole("button", { name: "Simpan Produk" }).click();
    await expect(adminPage.getByText(productName)).toBeVisible();

    // Fetch productId via authenticated API for assertions
    const productsRes = await (await adminContext.request.get("/api/admin/products")).json();
    const product = productsRes.items.find((p: any) => p.code === productCode);
    expect(product).toBeTruthy();

    await adminPage.getByRole("button", { name: "Overview", exact: true }).click();
    // Input manual stock (2 slots) via the website-only quick action
    await adminPage.getByRole("button", { name: "Tambah Stok", exact: true }).click();
    const manualSelect = adminPage.locator("form select").first();
    await manualSelect.selectOption(product.id);
    await adminPage.fill('input[placeholder*="Referensi Sumber"]', `E2E-MAN-${RUN_ID}`);
    await adminPage.fill('input[placeholder*="Jumlah Slot Sah"]', "2");
    await adminPage.fill('input[placeholder*="Kode / Referensi Hak Akses"]', `E2E-MAN-CODE-${RUN_ID}`);
    await adminPage.fill(
      'input[placeholder*="Payload Aktivasi Resmi"]',
      `https://official.example/redeem/E2E-MAN-${RUN_ID}`
    );
    await adminPage.getByRole("button", { name: "Tambah Stok Manual" }).click();
    await expect(adminPage.getByText("2 slot inventaris berhasil disimpan")).toBeVisible();

    // Bulk import 5, 10, and 100 slots via UI preview & commit
    for (const batchSize of [5, 10, 100]) {
      const lines = Array.from(
        { length: batchSize },
        (_, i) =>
          `E2E-B${batchSize}-${RUN_ID}-${i + 1} | https://official.example/redeem/B${batchSize}-${RUN_ID}-${i + 1} | E2E-BULK-${batchSize}`
      ).join("\n");

      await adminPage.locator("select").nth(1).selectOption(product.id);
      await adminPage.locator("textarea").fill(lines);
      await adminPage.getByRole("button", { name: "Preview & Validasi" }).click();
      await expect(adminPage.getByText(`Total: ${batchSize}`)).toBeVisible();
      await adminPage.getByRole("button", { name: "Simpan Baris Valid" }).click();
      await expect(adminPage.getByText(`${batchSize} slot berhasil diimpor`)).toBeVisible();
    }

    // Total slots for this product should now be 2 + 5 + 10 + 100 = 117 AVAILABLE
    const afterImport = await (await adminContext.request.get("/api/admin/products")).json();
    const pAfterImport = afterImport.items.find((p: any) => p.id === product.id);
    expect(pAfterImport.stockStats.available).toBe(117);

    // Generate claim token (2 slots) via Dashboard UI
    await adminPage.getByRole("button", { name: "Overview", exact: true }).click();
    await adminPage.getByRole("button", { name: "Generate Token", exact: true }).click();
    await adminPage.locator("form select").first().selectOption(product.id);
    await adminPage.locator('input[type="number"]').nth(1).fill("2"); // slotCount = 2
    await adminPage.fill('input[placeholder*="Ref Pembayaran Terverifikasi"]', `PAY-E2E-${RUN_ID}`);
    await adminPage.getByRole("button", { name: "Terbitkan Token & Reservasi Stok" }).click();
    await expect(adminPage.getByText("/claim/hd_clm_")).toBeVisible();

    const claimUrl = (await adminPage.locator("div.font-mono.text-blue-500").first().textContent())!.trim();
    expect(claimUrl).toContain("/claim/hd_clm_");
    const claimPath = new URL(claimUrl).pathname;

    // Verify stock reservation reduced available from 117 -> 115, reserved = 2
    const afterReserve = await (await adminContext.request.get("/api/admin/products")).json();
    const pAfterReserve = afterReserve.items.find((p: any) => p.id === product.id);
    expect(pAfterReserve.stockStats.available).toBe(115);
    expect(pAfterReserve.stockStats.reserved).toBe(2);

    // Separate Customer Browser Context opens claim link and redeems
    const customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const customerPage = await customerContext.newPage();
    await customerPage.goto(claimPath);
    await expect(customerPage.getByText("Token Aktif & Stok Direservasi")).toBeVisible();
    await expect(customerPage.getByText("2 Slot Individual")).toBeVisible();

    await customerPage.getByRole("button", { name: "Klaim Sekarang" }).click();
    await expect(customerPage.getByText("Klaim Hak Akses Berhasil")).toBeVisible();
    await expect(customerPage.getByText("https://official.example/redeem/")).toHaveCount(2);

    // Refresh customer page -> reopens same claim safely WITHOUT taking new stock
    await customerPage.reload();
    await expect(customerPage.getByText("Klaim Hak Akses Berhasil")).toBeVisible();
    await expect(customerPage.getByText("https://official.example/redeem/")).toHaveCount(2);

    const afterClaim = await (await adminContext.request.get("/api/admin/products")).json();
    const pAfterClaim = afterClaim.items.find((p: any) => p.id === product.id);
    expect(pAfterClaim.stockStats.available).toBe(115);
    expect(pAfterClaim.stockStats.reserved).toBe(0);
    expect(pAfterClaim.stockStats.claimed).toBe(2);

    // Concurrent race condition: generate 1 token and have TWO separate customer contexts redeem simultaneously
    const meData = await (await adminContext.request.get("/api/auth/me")).json();
    const csrf = meData.admin.csrfToken;
    const raceTokRes = await adminContext.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrf },
      data: {
        productId: product.id,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-RACE-E2E-${RUN_ID}`,
      },
    });
    const raceTok = (await raceTokRes.json()).token;

    const c1 = await browser.newContext();
    const c2 = await browser.newContext();
    const [r1, r2] = await Promise.all([
      c1.request.post("/api/claim/redeem", {
        data: { token: raceTok.rawToken, idempotencyKey: `e2e-race-1-${RUN_ID}` },
      }),
      c2.request.post("/api/claim/redeem", {
        data: { token: raceTok.rawToken, idempotencyKey: `e2e-race-2-${RUN_ID}` },
      }),
    ]);
    const statuses = [r1.status(), r2.status()].sort();
    expect(statuses).toEqual([200, 409]);
    await c1.close();
    await c2.close();

    // Revoke token test -> customer sees "Token Klaim Dibatalkan"
    const revTokRes = await adminContext.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrf },
      data: {
        productId: product.id,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-REV-E2E-${RUN_ID}`,
      },
    });
    const revTok = (await revTokRes.json()).token;
    await adminContext.request.post(`/api/admin/tokens/${revTok.id}/revoke`, {
      headers: { "x-csrf-token": csrf },
      data: { reason: "E2E revoke test" },
    });
    const revPage = await customerContext.newPage();
    await revPage.goto(new URL(revTok.claimUrl).pathname);
    await expect(revPage.getByText("Token Klaim Dibatalkan")).toBeVisible();

    // Out-of-stock test: create empty product & verify token generation fails with 409
    const emptyProdRes = await adminContext.request.post("/api/admin/products", {
      headers: { "x-csrf-token": csrf },
      data: {
        code: `E2E-EMPTY-${RUN_ID}`,
        name: `Empty Product ${RUN_ID}`,
        activationMode: "SELF_SERVICE",
        activationInstructions: "Dummy instructions for empty stock test",
        warrantyDays: 30,
        maxSlotsPerToken: 1,
        lowStockThreshold: 1,
        isActive: true,
      },
    });
    const emptyProd = (await emptyProdRes.json()).item;
    const oosRes = await adminContext.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrf },
      data: {
        productId: emptyProd.id,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-OOS-${RUN_ID}`,
      },
    });
    expect(oosRes.status()).toBe(409);

    // Warranty & replacement flow via Admin UI
    await adminPage.getByRole("button", { name: "Warranty & Replacement" }).click();
    const firstClaimOption = await adminPage.locator("form select").first().locator("option").nth(1).getAttribute("value");
    expect(firstClaimOption).toBeTruthy();
    await adminPage.locator("form select").first().selectOption(firstClaimOption!);
    await adminPage.locator("textarea").fill(`E2E warranty replacement test ${RUN_ID}`);
    await adminPage.getByRole("button", { name: "Terbitkan Link Pengganti" }).click();
    await expect(adminPage.getByText("Link Pengganti (Sekali Tampil)")).toBeVisible();

    await customerContext.close();
    await adminContext.close();
  });

  test("3. Dedicated admin 2FA TOTP enrollment and enforced 2FA login", async ({ browser }) => {
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await loginAsAdmin(adminPage);

    const meData = await (await adminContext.request.get("/api/auth/me")).json();
    const csrf = meData.admin.csrfToken;

    // Create temporary E2E admin user for 2FA testing (keeps seeded admin clean)
    const testEmail = `e2e.2fa.${RUN_ID.toLowerCase()}@homedigital.local`;
    const testPass = `Strong2fa!Pass${RUN_ID}`;
    const createRes = await adminContext.request.post("/api/admin/admins", {
      headers: { "x-csrf-token": csrf },
      data: {
        email: testEmail,
        name: `E2E 2FA Admin ${RUN_ID}`,
        password: testPass,
        roleCode: "OPERATIONS_ADMIN",
      },
    });
    expect(createRes.status()).toBe(201);
    await adminContext.close();

    // Log in as the new admin, set up TOTP 2FA via API/UI, then log out and verify 2FA login is enforced
    const twoFaContext = await browser.newContext();
    const twoFaPage = await twoFaContext.newPage();
    await loginAsAdmin(twoFaPage, testEmail, testPass);

    const me2 = await (await twoFaContext.request.get("/api/auth/me")).json();
    const setupRes = await twoFaContext.request.post("/api/auth/2fa", {
      headers: { "x-csrf-token": me2.admin.csrfToken },
    });
    const { secretBase32 } = await setupRes.json();

    const totp = new OTPAuth.TOTP({
      issuer: "HOME DIGITAL Claim Center",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    const code = totp.generate();

    const enableRes = await twoFaContext.request.put("/api/auth/2fa", {
      headers: { "x-csrf-token": me2.admin.csrfToken },
      data: { code },
    });
    expect(enableRes.status()).toBe(200);

    // Log out and log back in -> must prompt for 2FA code and succeed with valid TOTP
    await twoFaPage.getByRole("button", { name: "Keluar" }).click();
    await expect(twoFaPage).toHaveURL(/\/admin\/login/);

    await loginAsAdmin(twoFaPage, testEmail, testPass, totp.generate());
    await expect(twoFaPage.getByText("Stok Tersedia")).toBeVisible();
    await twoFaContext.close();
  });
});
