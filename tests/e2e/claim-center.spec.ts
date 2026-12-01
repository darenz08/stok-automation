import { test, expect } from "@playwright/test";

test.describe("HOME DIGITAL — ChatGPT Claim Center E2E", () => {
  test("Customer landing page renders cleanly without admin navigation", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("HOME DIGITAL")).toBeVisible();
    await expect(page.getByText("Klaim Akses ChatGPT Anda")).toBeVisible();
    await expect(page.getByText("bukan merupakan situs resmi OpenAI", { exact: false })).toBeVisible();
    await expect(page.getByText("Administrator Management")).toHaveCount(0);
  });

  test("Invalid claim token shows clear error state without crashing", async ({ page }) => {
    await page.goto("/claim/hd_clm_invalid_token_1234567890");
    await expect(page.getByText("Token Klaim Tidak Valid")).toBeVisible();
  });

  test("Unauthenticated visitor to /admin is redirected to /admin/login and can log in", async ({
    page,
  }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);

    await page.fill("#admin-email", process.env.SEED_ADMIN_EMAIL || "admin@homedigital.local");
    await page.fill("#admin-password", process.env.SEED_ADMIN_PASSWORD || "ChangeMe!StrongAdmin2026");
    await page.click('button[type="submit"]');

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("Stok Tersedia")).toBeVisible();
    await expect(page.getByText("Inventory Management")).toBeVisible();
    await expect(page.getByText("Claim Token Management")).toBeVisible();
  });

  test("Unauthorized API access to /api/admin/overview returns 401", async ({ request }) => {
    const res = await request.get("/api/admin/overview");
    expect(res.status()).toBe(401);
  });
});
