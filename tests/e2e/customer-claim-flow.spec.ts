import { test, expect } from "@playwright/test";
import crypto from "node:crypto";

const RUN_ID = crypto.randomBytes(3).toString("hex").toUpperCase();
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || "ops.staging@homedigital.id";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "StagingSuperAdmin!2026";

test.describe("Customer Landing & Claim Flow (Legacy + Structured Pipe Formats)", () => {
  test("validates bad inputs on /, then redeems both legacy and structured '|' tokens via Lanjutkan -> Klaim Sekarang", async ({
    browser,
  }) => {
    // 1. Admin logs in and creates test product + 1 legacy slot + 1 structured '|' slot
    const adminCtx = await browser.newContext();
    const loginRes = await adminCtx.request.post("/api/auth/login", {
      data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    expect(loginRes.status()).toBe(200);
    const { csrfToken } = await loginRes.json();
    const notifications = () => adminCtx.request.get("/api/admin/notifications?pageSize=1").then(r => r.json());
    const initialNotifications = (await notifications()).total;

    const prodRes = await adminCtx.request.post("/api/admin/products", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        code: `E2E-FLOW-${RUN_ID}`,
        name: `E2E Claim Flow Product ${RUN_ID}`,
        activationMode: "SELF_SERVICE",
        activationInstructions: "Salin data aktivasi resmi Anda di bawah ini.",
        warrantyDays: 30,
        maxSlotsPerToken: 2,
        lowStockThreshold: 2,
        isActive: true,
      },
    });
    expect(prodRes.status()).toBe(201);
    const product = (await prodRes.json()).item;

    // Insert 1 LEGACY slot
    const legImport = await adminCtx.request.post("/api/admin/inventory/import", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        productId: product.id,
        format: "MULTILINE",
        rawContent: `LEG-${RUN_ID} | https://official.example/redeem/LEGACY-${RUN_ID} | LEG-SRC`,
        commit: true,
      },
    });
    expect(legImport.status()).toBe(201);

    // Generate 1-slot token for LEGACY slot
    const legTokRes = await adminCtx.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        productId: product.id,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-LEG-${RUN_ID}`,
      },
    });
    expect(legTokRes.status()).toBe(201);
    const legTok = (await legTokRes.json()).token;

    // Insert 1 STRUCTURED '|' slot
    const structImport = await adminCtx.request.post("/api/admin/inventory/import", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        productId: product.id,
        format: "PIPE_STRUCTURED",
        rawContent: `  seat.${RUN_ID.toLowerCase()}@homedigital.id  |  INVITE-STRUCT-${RUN_ID}  |  https://support.homedigital.id/guide  |  Paket 1 Bulan  `,
        allowDuplicateLines: true,
        commit: true,
      },
    });
    expect(structImport.status()).toBe(201);

    // Generate 1-slot token for STRUCTURED slot
    const structTokRes = await adminCtx.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        productId: product.id,
        slotCount: 1,
        ttlHours: 24,
        verifiedPaymentRef: `PAY-STRUCT-${RUN_ID}`,
      },
    });
    expect(structTokRes.status()).toBe(201);
    const structTok = (await structTokRes.json()).token;

    // 2. Customer Browser Context: test invalid & payment-ref inputs first
    const custCtx1 = await browser.newContext();
    const page1 = await custCtx1.newPage();
    await page1.goto("/");

    // Payment reference entered by mistake -> clear Indonesian error alert
    await page1.fill("#claim-token-input", "TG-VERIFIED-283887");
    await page1.click('button[type="submit"]');
    await expect(page1.getByText("Referensi Pembayaran, bukan Token Klaim")).toBeVisible();

    // Non-existent token -> clear Indonesian error alert
    await page1.fill("#claim-token-input", "hd_clm_invalid_nonexistent_token_123456");
    await page1.click('button[type="submit"]');
    await expect(page1.getByText("Token klaim tidak ditemukan")).toBeVisible();

    // 3. Customer pastes RAW TOKEN for LEGACY stock -> clicks Lanjutkan -> Klaim Sekarang
    const easyCode = legTok.rawToken.toLowerCase().replaceAll("-", "");
    await page1.fill("#claim-token-input", easyCode);
    await page1.click('button[type="submit"]');
    await expect(page1).toHaveURL(new RegExp(`/claim/${easyCode}$`));
    await expect(page1.getByText("Token Aktif & Stok Direservasi")).toBeVisible();

    await page1.getByRole("button", { name: "Klaim Sekarang" }).click();
    await expect(page1.getByText("Klaim Hak Akses Berhasil")).toBeVisible();
    await expect(page1.getByText(`https://official.example/redeem/LEGACY-${RUN_ID}`)).toBeVisible();

    // Verify stock: 1 CLAIMED, 1 RESERVED (for structTok), 0 AVAILABLE
    const pMid = (await (await adminCtx.request.get("/api/admin/products")).json()).items.find(
      (p: any) => p.id === product.id
    );
    expect(pMid.stockStats.claimed).toBe(1);
    expect(pMid.stockStats.reserved).toBe(1);
    await custCtx1.close();

    // 4. Separate Customer Browser Context pastes FULL URL for STRUCTURED '|' stock -> Lanjutkan -> Klaim Sekarang
    const custCtx2 = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
    const page2 = await custCtx2.newPage();
    await page2.goto("/");

    await page2.fill("#claim-token-input", structTok.claimUrl);
    await page2.click('button[type="submit"]');
    await expect(page2).toHaveURL(new RegExp(`/claim/${structTok.rawToken}$`));
    await expect(page2.getByText("Token Aktif & Stok Direservasi")).toBeVisible();

    await expect(page2.locator("#customer-email, #customer-note")).toHaveCount(0);
    await page2.getByRole("button", { name: "Klaim Sekarang" }).click();
    await expect(page2.getByText("Klaim Hak Akses Berhasil")).toBeVisible();

    // Verify ALL 4 separate structured columns & copy buttons render cleanly
    await expect(page2.getByText("Email / Referensi")).toBeVisible();
    await expect(page2.getByText(`seat.${RUN_ID.toLowerCase()}@homedigital.id`)).toBeVisible();
    await expect(page2.getByText("Kode Aktivasi Resmi")).toBeVisible();
    await expect(page2.getByText(`INVITE-STRUCT-${RUN_ID}`)).toBeVisible();
    await expect(page2.getByText("Support Link / Panduan")).toBeVisible();
    await expect(page2.getByRole("link", { name: "Buka Panduan" }))
      .toHaveAttribute("href", "https://support.homedigital.id/guide");
    await expect(page2.getByText("Keterangan")).toBeVisible();
    await expect(page2.getByText("Paket 1 Bulan")).toBeVisible();
    await expect(page2.getByRole("button", { name: "Salin", exact: true })).toHaveCount(4);

    await page2.getByRole("button", { name: "Salin Semua Data" }).click();
    await expect.poll(() => page2.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"))).toBe([
      `Email / Referensi: seat.${RUN_ID.toLowerCase()}@homedigital.id`,
      `Kode Aktivasi Resmi: INVITE-STRUCT-${RUN_ID}`,
      "Support Link / Panduan: https://support.homedigital.id/guide",
      "Keterangan: Paket 1 Bulan",
    ].join("\n"));

    // Refresh page -> reopens exact same structured claim without consuming extra stock
    await page2.reload();
    await expect(page2.getByText("Klaim Hak Akses Berhasil")).toBeVisible();
    await expect(page2.getByText(`INVITE-STRUCT-${RUN_ID}`)).toBeVisible();

    // Verify final stock: 2 CLAIMED, 0 RESERVED, 0 AVAILABLE
    const pEnd = (await (await adminCtx.request.get("/api/admin/products")).json()).items.find(
      (p: any) => p.id === product.id
    );
    expect(pEnd.stockStats.claimed).toBe(2);
    expect(pEnd.stockStats.reserved).toBe(0);
    expect(pEnd.stockStats.available).toBe(0);

    // Claims generate notifications for the website.
    const notifRes = await notifications();
    expect(notifRes.total).toBeGreaterThan(initialNotifications);

    const additionalStock = await adminCtx.request.post("/api/admin/inventory/import", {
      headers: { "x-csrf-token": csrfToken },
      data: {
        productId: product.id,
        format: "TXT",
        rawContent: `BULK-OPTIONAL-1-${RUN_ID}\nBULK-OPTIONAL-2-${RUN_ID}`,
        commit: true,
      },
    });
    expect(additionalStock.status()).toBe(201);
    const bulk = await adminCtx.request.post("/api/admin/tokens", {
      headers: { "x-csrf-token": csrfToken },
      data: { productId: product.id, slotCount: 1, quantity: 2, ttlHours: 24 },
    });
    expect(bulk.status()).toBe(201);
    const bulkTokens = (await bulk.json()).tokens;
    expect(bulkTokens.map((token: { verifiedPaymentRef: string }) => token.verifiedPaymentRef))
      .toEqual(["", ""]);

    await custCtx2.close();
    await adminCtx.close();
  });
});
