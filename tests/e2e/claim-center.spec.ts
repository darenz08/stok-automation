import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import * as OTPAuth from "otpauth";

const RUN_ID = crypto.randomBytes(3).toString("hex").toUpperCase();
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || "ops.staging@homedigital.id";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "StagingSuperAdmin!2026";

async function loginAsAdmin(page: any, identifier = ADMIN_EMAIL, password = ADMIN_PASSWORD, totp?: string) {
  await page.goto("/admin/login");
  await page.fill("#admin-identifier", identifier);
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
    await expect(page.getByText("Klaim Produk Digital Anda")).toBeVisible();
    await expect(page).toHaveTitle("HOME DIGITAL — Portal Klaim Produk Digital");
    await expect.poll(() => page.locator("header img").evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await expect(page.getByText("bukan merupakan situs resmi OpenAI", { exact: false })).toBeVisible();
    await expect(page.getByText("Akun Admin")).toHaveCount(0);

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
    await expect(page.getByText("Masuk Admin", { exact: true })).toBeVisible();
    await expect(page.locator("img")).toBeVisible();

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
    await expect(adminPage.locator("aside").getByText("Dashboard Admin")).toBeVisible();
    await expect(adminPage.locator("aside img")).toBeVisible();
    await expect(adminPage.getByText("Stok Tersedia")).toBeVisible();

    // Verify CSRF protection on authenticated POST without x-csrf-token
    const csrfAttempt = await adminContext.request.post("/api/admin/products", {
      data: { code: "NO-CSRF" },
    });
    expect(csrfAttempt.status()).toBe(403);

    // Create dedicated E2E product via UI
    await adminPage.getByRole("button", { name: "Produk" }).click();
    const productName = `E2E ChatGPT Voucher ${RUN_ID}`;
    const productForm = adminPage.locator("form").filter({ hasText: "Tambah Produk" });
    await expect(productForm.locator("input, textarea, select")).toHaveCount(2);
    await adminPage.getByLabel("Nama Produk").fill(productName);
    await adminPage.getByLabel("Durasi (hari)").fill("14");
    await adminPage.getByRole("button", { name: "Simpan Produk" }).click();
    await expect(adminPage.getByText(productName)).toBeVisible();

    // Fetch productId via authenticated API for assertions
    const productsRes = await (await adminContext.request.get("/api/admin/products")).json();
    const product = productsRes.items.find((p: any) => p.name === productName);
    expect(product).toMatchObject({ description: "Durasi akses 14 hari", activationMode: "SELF_SERVICE", warrantyDays: 30 });

    const usageGuide = "1. Buka tautan resmi.\n2. Gunakan kode aktivasi produk Anda.";
    await adminPage.getByRole("row").filter({ hasText: productName })
      .getByRole("button", { name: "Edit Panduan" }).click();
    await expect(adminPage.getByLabel("Langkah Penggunaan")).toHaveValue(product.activationInstructions);
    await adminPage.getByLabel("Langkah Penggunaan").fill(usageGuide);
    await adminPage.getByRole("button", { name: "Simpan Panduan" }).click();
    await expect(adminPage.getByText("Panduan produk berhasil disimpan.")).toBeVisible();
    const updated = (await (await adminContext.request.get("/api/admin/products")).json()).items
      .find((p: any) => p.id === product.id);
    expect(updated).toMatchObject({
      activationInstructions: usageGuide,
      activationMode: product.activationMode,
      maxSlotsPerToken: product.maxSlotsPerToken,
      description: product.description,
    });

    await adminPage.getByRole("button", { name: "Ringkasan", exact: true }).click();
    // Input manual stock (2 slots) via the website-only quick action
    await adminPage.getByRole("button", { name: "Tambah Stok", exact: true }).click();
    const manualSelect = adminPage.locator("form select").first();
    await manualSelect.selectOption(product.id);
    const singleStock = adminPage.locator("form").filter({ hasText: "Tambah Stok Satuan" });
    await expect(singleStock.locator("input")).toHaveCount(4);
    for (const slot of [1, 2]) {
      await singleStock.getByLabel("Email Referensi").fill(`voucher-${slot}-${RUN_ID.toLowerCase()}@example.org`);
      await singleStock.getByLabel("Sandi Aktivasi").fill(`E2E-MAN-CODE-${slot}-${RUN_ID}`);
      await singleStock.getByLabel("Link Buat Kode").fill(
        `https://official.example/redeem/E2E-MAN-${slot}-${RUN_ID}`
      );
      if (slot === 1) {
        await singleStock.getByLabel("Keterangan (opsional)").fill("Gunakan sebelum masa aktivasi berakhir.");
      }
      await singleStock.getByRole("button", { name: "Simpan Stok", exact: true }).click();
      await expect(singleStock.getByLabel("Sandi Aktivasi")).toBeEmpty();
    }

    // Bulk import 5, 10, and 100 slots via UI preview & commit
    for (const batchSize of [5, 10, 100]) {
      const lines = Array.from(
        { length: batchSize },
        (_, i) =>
          `E2E-B${batchSize}-${RUN_ID}-${i + 1} | https://official.example/redeem/B${batchSize}-${RUN_ID}-${i + 1} | E2E-BULK-${batchSize}`
      ).join("\n");

      await adminPage.locator("select").nth(1).selectOption(product.id);
      await adminPage.locator("textarea").fill(lines);
      await adminPage.getByRole("button", { name: "Periksa Stok" }).click();
      await expect(adminPage.getByText(`Total: ${batchSize}`)).toBeVisible();
      await adminPage.getByRole("button", { name: "Simpan Stok Valid" }).click();
      await expect(adminPage.getByText(`${batchSize} slot berhasil diimpor`)).toBeVisible();
    }

    // Total slots for this product should now be 2 + 5 + 10 + 100 = 117 AVAILABLE
    const afterImport = await (await adminContext.request.get("/api/admin/products")).json();
    const pAfterImport = afterImport.items.find((p: any) => p.id === product.id);
    expect(pAfterImport.stockStats.available).toBe(117);

    await adminPage.locator("details").filter({ hasText: "Format stok" }).locator("summary").click();
    const target = adminPage.locator("select").nth(1);
    const format = adminPage.locator("select").nth(2);
    const input = adminPage.locator("textarea");
    const preview = adminPage.getByRole("button", { name: "Periksa Stok" });
    const save = adminPage.getByRole("button", { name: "Simpan Stok Valid" });
    const otherProduct = afterImport.items.find((p: any) => p.id !== product.id);
    expect(otherProduct).toBeTruthy();
    const changes = [
      () => target.selectOption(otherProduct.id),
      () => input.fill("VOUCHER-EDITED"),
      () => format.selectOption("TXT"),
      () => adminPage.getByRole("checkbox", { name: /Izinkan baris duplikat/ }).click(),
    ];
    for (const change of changes) {
      await target.selectOption(product.id);
      await format.selectOption("MULTILINE");
      await input.fill("VOUCHER-PREVIEW");
      await preview.click();
      await expect(save).toBeEnabled();
      await change();
      await expect(save).toBeDisabled();
    }

    let deliverOlder!: () => void;
    const olderCanFinish = new Promise<void>((resolve) => { deliverOlder = resolve; });
    let olderPrepared!: () => void;
    const olderIsPrepared = new Promise<void>((resolve) => { olderPrepared = resolve; });
    await adminPage.route("**/api/admin/inventory/import", async (route) => {
      if (route.request().postDataJSON().rawContent === "VOUCHER-OLDER") {
        const response = await route.fetch();
        olderPrepared();
        await olderCanFinish;
        await route.fulfill({ response });
      } else {
        await route.continue();
      }
    });
    await input.fill("VOUCHER-OLDER");
    await preview.click();
    await olderIsPrepared;
    try {
      await input.fill("VOUCHER-NEWER-1\nVOUCHER-NEWER-2");
      await preview.click();
      await expect(adminPage.getByText("Total: 2 | Valid:", { exact: false })).toBeVisible();
      const olderResponse = adminPage.waitForResponse((response) =>
        response.url().endsWith("/api/admin/inventory/import") &&
        response.request().postDataJSON().rawContent === "VOUCHER-OLDER"
      );
      deliverOlder();
      await (await olderResponse).finished();
      await expect(adminPage.getByText("Total: 2 | Valid:", { exact: false })).toBeVisible();
      await expect(save).toBeEnabled();
    } finally {
      deliverOlder();
      await adminPage.unroute("**/api/admin/inventory/import");
    }

    // Generate claim token (2 slots) via Dashboard UI
    await adminPage.getByRole("button", { name: "Ringkasan", exact: true }).click();
    await adminPage.getByRole("button", { name: "Buat Token", exact: true }).click();
    await adminPage.locator("form select").first().selectOption(product.id);
    await expect(adminPage.getByText("1 token · 1 slot per token · berlaku 24 jam")).toBeVisible();
    await expect(adminPage.getByRole("spinbutton", { name: "Slot per Token" })).toBeHidden();
    await adminPage.getByText("Opsi Lanjutan", { exact: true }).click();
    await adminPage.getByRole("spinbutton", { name: "Slot per Token" }).fill("2");
    await expect(adminPage.getByLabel("Nomor Order atau ID Pembayaran (Opsional)")).toBeEmpty();
    await adminPage.getByRole("button", { name: "Buat Token Klaim" }).click();
    await expect(adminPage.getByText("/claim/HD-")).toBeVisible();
    await expect(adminPage.getByRole("button", { name: "Salin Kode" })).toBeVisible();

    const claimUrl = (await adminPage.locator("div.font-mono.text-blue-500").first().textContent())!.trim();
    expect(claimUrl).toContain("/claim/HD-");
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
    await expect(customerPage.locator("header").getByText("Portal Klaim Produk Digital")).toBeVisible();
    await expect(customerPage.locator("header img")).toBeVisible();
    await expect(customerPage.getByText("Durasi akses 14 hari", { exact: true })).toBeVisible();
    await expect(customerPage.getByText("Token Aktif & Stok Direservasi")).toBeVisible();
    await expect(customerPage.getByText("2 Slot Individual")).toBeVisible();

    await customerPage.getByRole("button", { name: "Klaim Sekarang" }).click();
    await expect(customerPage.getByText("Klaim Hak Akses Berhasil")).toBeVisible();
    await expect(customerPage.getByText("Langkah Penggunaan:", { exact: true })).toBeVisible();
    await expect(customerPage.getByText(/Gunakan kode aktivasi produk Anda/)).toBeVisible();
    await expect(customerPage.getByText("https://official.example/redeem/")).toHaveCount(2);
    await expect(customerPage.getByText("Gunakan sebelum masa aktivasi berakhir.")).toBeVisible();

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
    await adminPage.getByRole("button", { name: "Garansi" }).click();
    const firstClaimOption = await adminPage.locator("form select").first().locator("option").nth(1).getAttribute("value");
    expect(firstClaimOption).toBeTruthy();
    await adminPage.locator("form select").first().selectOption(firstClaimOption!);
    await adminPage.locator("textarea").fill(`E2E warranty replacement test ${RUN_ID}`);
    await adminPage.getByRole("button", { name: "Terbitkan Link Pengganti" }).click();
    await expect(adminPage.getByText("Link Pengganti (Sekali Tampil)")).toBeVisible();

    await adminPage.getByRole("button", { name: "Produk", exact: true }).click();
    const renamed = `Voucher Baru ${RUN_ID}`;
    await adminPage.getByRole("row").filter({ hasText: productName })
      .getByRole("button", { name: "Edit Nama" }).click();
    await expect(adminPage.getByLabel("Nama Produk Baru")).toHaveValue(productName);
    await adminPage.getByLabel("Nama Produk Baru").fill(renamed);
    await adminPage.getByRole("button", { name: "Simpan Nama" }).click();
    const productRow = adminPage.getByRole("row").filter({ hasText: renamed });
    await expect(productRow).toBeVisible();
    await expect(productRow.getByRole("button", { name: "Hapus Permanen" })).toHaveCount(0);
    const deleteInUse = await adminContext.request.delete(`/api/admin/products/${product.id}`, {
      headers: { "x-csrf-token": csrf },
    });
    expect(deleteInUse.status()).toBe(409);
    const renamedProduct = (await (await adminContext.request.get("/api/admin/products")).json()).items
      .find((entry: any) => entry.id === product.id);
    expect(renamedProduct).toMatchObject({
      name: renamed,
      code: product.code,
      activationMode: product.activationMode,
      activationInstructions: usageGuide,
    });
    await customerPage.reload();
    await expect(customerPage.getByText(renamed, { exact: true })).toBeVisible();
    await adminPage.getByRole("button", { name: "Stok", exact: true }).click();
    await expect(adminPage.getByLabel("Produk untuk stok satuan").locator(`option[value="${product.id}"]`))
      .toContainText(renamed);
    await adminPage.getByRole("button", { name: "Token Klaim", exact: true }).click();
    await expect(adminPage.getByLabel("Produk untuk token").locator(`option[value="${product.id}"]`))
      .toContainText(renamed);

    await adminPage.getByRole("button", { name: "Produk", exact: true }).click();
    const unusedName = `Produk Kosong ${RUN_ID}`;
    const empty = await adminContext.request.post("/api/admin/products", {
      headers: { "x-csrf-token": csrf },
      data: { name: unusedName, durationDays: 14 },
    });
    expect(empty.status()).toBe(201);
    const unused = (await empty.json()).item;
    expect((await adminContext.request.delete(`/api/admin/products/${unused.id}`)).status()).toBe(403);
    await adminPage.getByRole("button", { name: "Muat Ulang" }).click();
    const unusedRow = adminPage.getByRole("row").filter({ hasText: unusedName });
    const confirmation = adminPage.waitForEvent("dialog").then(async (dialog: any) => {
      expect(dialog.message()).toContain(unusedName);
      await dialog.accept();
    });
    await unusedRow.getByRole("button", { name: "Hapus Permanen" }).click();
    await confirmation;
    await expect(unusedRow).toHaveCount(0);
    expect((await (await adminContext.request.get("/api/admin/products")).json()).items
      .some((entry: any) => entry.id === unused.id)).toBe(false);

    adminPage.once("dialog", (dialog: any) => dialog.accept());
    await productRow.getByRole("button", { name: "Arsipkan", exact: true }).click();
    await expect(productRow).toHaveCount(0);

    await adminPage.getByRole("button", { name: "Token Klaim", exact: true }).click();
    const tokenProduct = adminPage.getByLabel("Produk untuk token");
    await expect(tokenProduct.locator(`option[value="${product.id}"]`)).toHaveCount(0);
    await customerPage.reload();
    await expect(customerPage.getByText("Klaim Hak Akses Berhasil")).toBeVisible();

    await adminPage.getByRole("button", { name: "Produk", exact: true }).click();
    await adminPage.getByRole("button", { name: "Lihat Arsip", exact: true }).click();
    await productRow.getByRole("button", { name: "Aktifkan Kembali", exact: true }).click();
    await expect(productRow).toHaveCount(0);
    await adminPage.getByRole("button", { name: "Lihat Produk Aktif", exact: true }).click();
    await expect(productRow).toBeVisible();

    await customerContext.close();
    await adminContext.close();
  });

  test("Admin can confirm permanent deletion of unused stock from the stock list", async ({ page, request }) => {
    const login = await page.request.post("/api/auth/login", {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(login.ok()).toBe(true);
    const { csrfToken } = await login.json();
    const headers = { "x-csrf-token": csrfToken };
    const productResponse = await page.request.post("/api/admin/products", {
      headers,
      data: { name: `E2E Stock Delete ${RUN_ID}`, durationDays: 14 },
    });
    expect(productResponse.ok()).toBe(true);
    const { item: product } = await productResponse.json();
    const stockResponse = await page.request.post("/api/admin/inventory", {
      headers,
      data: {
        productId: product.id,
        sourceReference: "E2E-STOCK-DELETE",
        entitlementCode: `E2E-DELETE-${RUN_ID}`,
        fulfillmentPayload: "https://official.example/redeem",
        slotCount: 1,
      },
    });
    expect(stockResponse.ok()).toBe(true);
    const { items: [slot] } = await (await page.request.get(
      `/api/admin/inventory?productId=${product.id}`
    )).json();
    const slotUrl = `/api/admin/inventory/${slot.id}`;
    expect((await request.delete(slotUrl)).status()).toBe(401);
    expect((await page.request.delete(slotUrl)).status()).toBe(403);

    await page.goto("/admin");
    await page.getByRole("button", { name: "Stok", exact: true }).click();
    const row = page.getByRole("row").filter({ hasText: slot.slotCode });
    const deleteButton = row.getByRole("button", { name: "Hapus Stok" });
    page.once("dialog", (dialog) => dialog.dismiss());
    await deleteButton.click();
    await expect(row).toBeVisible();
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain(slot.slotCode);
      await dialog.accept();
    });
    await deleteButton.click();
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Stok dihapus permanen.")).toBeVisible();
    expect((await page.request.delete(slotUrl, { headers })).status()).toBe(404);
  });

  test("3. Dedicated admin 2FA TOTP enrollment and enforced 2FA login", async ({ browser }) => {
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await loginAsAdmin(adminPage);

    const meData = await (await adminContext.request.get("/api/auth/me")).json();
    const csrf = meData.admin.csrfToken;

    // Create temporary E2E admin user for 2FA testing (keeps seeded admin clean)
    const testEmail = `e2e.2fa.${RUN_ID.toLowerCase()}@homedigital.local`;
    const testUsername = `e2e-2fa-${RUN_ID.toLowerCase()}`;
    const testPass = `Strong2fa!Pass${RUN_ID}`;
    const createRes = await adminContext.request.post("/api/admin/admins", {
      headers: { "x-csrf-token": csrf },
      data: {
        email: testEmail,
        username: testUsername,
        name: `E2E 2FA Admin ${RUN_ID}`,
        password: testPass,
        roleCode: "OPERATIONS_ADMIN",
      },
    });
    expect(createRes.status()).toBe(201);
    const duplicate = await adminContext.request.post("/api/admin/admins", {
      headers: { "x-csrf-token": csrf },
      data: {
        email: `duplicate.${testEmail}`,
        username: testUsername.toUpperCase(),
        name: "Duplicate username fixture",
        password: testPass,
        roleCode: "OPERATIONS_ADMIN",
      },
    });
    expect(duplicate.status()).toBe(409);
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

    await loginAsAdmin(twoFaPage, testUsername.toUpperCase(), testPass, totp.generate());
    await expect(twoFaPage.getByText("Stok Tersedia")).toBeVisible();
    await twoFaContext.close();
  });
});
