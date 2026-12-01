"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  Boxes,
  KeyRound,
  ClipboardCheck,
  BookmarkCheck,
  ShieldAlert,
  Users,
  Bell,
  FileSearch,
  Activity,
  Settings,
  LogOut,
  Sun,
  Moon,
  RefreshCw,
  Copy,
  Check,
  Download,
  Menu,
  X,
} from "lucide-react";
import {
  WarrantyPanel,
  AdminsPanel,
  NotificationsPanel,
  AuditLogsPanel,
  SystemHealthPanel,
  SettingsPanel,
} from "./AdminPanelsExtra";

export interface AdminInfo {
  id: string;
  email: string;
  name: string;
  roleCode: string;
  roleName: string;
  permissions: string[];
  totpEnabled: boolean;
  csrfToken: string;
}

type MenuId =
  | "overview"
  | "products"
  | "inventory"
  | "tokens"
  | "claims"
  | "reservations"
  | "warranty"
  | "admins"
  | "notifications"
  | "audit"
  | "health"
  | "settings";

const MENU_ITEMS: Array<{ id: MenuId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "products", label: "Product Configuration", icon: Package },
  { id: "inventory", label: "Inventory Management", icon: Boxes },
  { id: "tokens", label: "Claim Token Management", icon: KeyRound },
  { id: "claims", label: "Customer Claims", icon: ClipboardCheck },
  { id: "reservations", label: "Reservation Management", icon: BookmarkCheck },
  { id: "warranty", label: "Warranty & Replacement", icon: ShieldAlert },
  { id: "admins", label: "Administrator Management", icon: Users },
  { id: "notifications", label: "Notification Center", icon: Bell },
  { id: "audit", label: "Audit Logs", icon: FileSearch },
  { id: "health", label: "System Health", icon: Activity },
  { id: "settings", label: "Settings", icon: Settings },
];

export function formatWib(iso: string | null | undefined): string {
  if (!iso) return "-";
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso)) + " WIB"
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    AVAILABLE: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
    ACTIVE: "bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30",
    COMPLETED: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
    SENT: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
    HEALTHY: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
    RESERVED: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    PENDING_ACTIVATION: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    PENDING: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    CLAIMED: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30",
    CONSUMED: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30",
    EXPIRED: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
    RELEASED: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
    DISABLED: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30",
    REVOKED: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30",
    FAILED: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30",
    REPLACED: "bg-purple-500/15 text-purple-600 dark:text-purple-300 border-purple-500/30",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
        styles[status] || "bg-slate-500/10 text-slate-500 border-slate-500/20"
      }`}
    >
      {status}
    </span>
  );
}

export default function AdminDashboardApp({ initialAdmin, telegramEnabled }: { initialAdmin: AdminInfo; telegramEnabled: boolean }) {
  const router = useRouter();
  const [activeMenu, setActiveMenu] = useState<MenuId>("overview");
  const [darkMode, setDarkMode] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Shared state
  const [overview, setOverview] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any>({ items: [], total: 0 });
  const [tokens, setTokens] = useState<any>({ items: [], total: 0 });
  const [claims, setClaims] = useState<any>({ items: [], total: 0 });
  const [reservations, setReservations] = useState<any>({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);

  // Filters
  const [invSearch, setInvSearch] = useState("");
  const [invStatus, setInvStatus] = useState("");
  const [tokenSearch, setTokenSearch] = useState("");
  const [tokenStatus, setTokenStatus] = useState("");
  const [claimSearch, setClaimSearch] = useState("");

  // Forms
  const [newProduct, setNewProduct] = useState({
    code: "",
    name: "",
    description: "",
    activationMode: "ADMIN_ASSISTED",
    activationInstructions: "Masukkan email pribadi Anda. Admin akan memproses aktivasi resmi.",
    warrantyDays: 30,
    maxSlotsPerToken: 5,
    lowStockThreshold: 5,
  });

  const [manualSlot, setManualSlot] = useState({
    productId: "",
    sourceReference: "",
    entitlementCode: "",
    fulfillmentPayload: "",
    slotCount: 1,
    allowDuplicateReference: true,
    expiresAt: "",
    internalNotes: "",
  });

  const [importForm, setImportForm] = useState({
    productId: "",
    format: "MULTILINE" as "MULTILINE" | "PIPE_STRUCTURED" | "CSV" | "TXT",
    rawContent: "",
    defaultSourceReference: "BATCH_IMPORT",
    internalNotes: "",
    allowDuplicateLines: true,
  });
  const [importPreview, setImportPreview] = useState<any>(null);

  const [tokenForm, setTokenForm] = useState({
    productId: "",
    quantity: 1,
    slotCount: 1,
    ttlHours: 24,
    verifiedPaymentRef: "",
    customerReference: "",
    notes: "",
  });
  const [generatedTokens, setGeneratedTokens] = useState<any[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  const showToast = useCallback((type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const apiFetch = useCallback(
    async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers || {});
      if (options.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      if (options.method && !["GET", "HEAD"].includes(options.method.toUpperCase())) {
        headers.set("x-csrf-token", initialAdmin.csrfToken);
      }
      const res = await fetch(url, { ...options, headers, cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          router.push("/admin/login");
        }
        throw new Error(data?.error?.message || `Request failed (${res.status})`);
      }
      return data;
    },
    [initialAdmin.csrfToken, router]
  );

  const loadProducts = useCallback(async () => {
    const data = await apiFetch("/api/admin/products");
    setProducts(data.items || []);
    if (data.items?.length > 0) {
      const firstId = data.items[0].id;
      setManualSlot((p) => (p.productId ? p : { ...p, productId: firstId }));
      setImportForm((p) => (p.productId ? p : { ...p, productId: firstId }));
      setTokenForm((p) => (p.productId ? p : { ...p, productId: firstId }));
    }
  }, [apiFetch]);

  const refreshActiveTab = useCallback(async () => {
    setLoading(true);
    try {
      if (activeMenu === "overview") {
        setOverview(await apiFetch("/api/admin/overview"));
      } else if (activeMenu === "products") {
        await loadProducts();
      } else if (activeMenu === "inventory") {
        await loadProducts();
        const qs = new URLSearchParams({
          page: "1",
          pageSize: "30",
          ...(invSearch ? { search: invSearch } : {}),
          ...(invStatus ? { status: invStatus } : {}),
        });
        setInventory(await apiFetch(`/api/admin/inventory?${qs}`));
      } else if (activeMenu === "tokens") {
        await loadProducts();
        const qs = new URLSearchParams({
          page: "1",
          pageSize: "30",
          ...(tokenSearch ? { search: tokenSearch } : {}),
          ...(tokenStatus ? { status: tokenStatus } : {}),
        });
        setTokens(await apiFetch(`/api/admin/tokens?${qs}`));
      } else if (activeMenu === "claims") {
        const qs = new URLSearchParams({
          page: "1",
          pageSize: "30",
          ...(claimSearch ? { search: claimSearch } : {}),
        });
        setClaims(await apiFetch(`/api/admin/claims?${qs}`));
      } else if (activeMenu === "reservations") {
        setReservations(await apiFetch("/api/admin/reservations?page=1&pageSize=30"));
      }
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [activeMenu, apiFetch, loadProducts, invSearch, invStatus, tokenSearch, tokenStatus, claimSearch, showToast]);

  useEffect(() => {
    if (["overview", "products", "inventory", "tokens", "claims", "reservations"].includes(activeMenu)) {
      refreshActiveTab();
    }
  }, [activeMenu, refreshActiveTab]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/admin/login");
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch("/api/admin/products", {
        method: "POST",
        body: JSON.stringify(newProduct),
      });
      showToast("success", "Produk berhasil ditambahkan.");
      setNewProduct({ ...newProduct, code: "", name: "", description: "" });
      await loadProducts();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menambah produk.");
    }
  }

  async function handleAddManualSlot(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...manualSlot,
        expiresAt: manualSlot.expiresAt ? new Date(manualSlot.expiresAt).toISOString() : null,
      };
      const res = await apiFetch("/api/admin/inventory", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast("success", `${res.createdCount} slot inventaris berhasil disimpan.`);
      setManualSlot({
        ...manualSlot,
        entitlementCode: "",
        fulfillmentPayload: "",
        internalNotes: "",
      });
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan slot.");
    }
  }

  async function handlePreviewImport() {
    try {
      const res = await apiFetch("/api/admin/inventory/import", {
        method: "POST",
        body: JSON.stringify({ ...importForm, commit: false }),
      });
      setImportPreview(res);
      showToast("success", `Preview selesai: ${res.summary.validCount} valid, ${res.summary.invalidCount} bermasalah.`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal memproses preview.");
    }
  }

  async function handleCommitImport() {
    try {
      const res = await apiFetch("/api/admin/inventory/import", {
        method: "POST",
        body: JSON.stringify({ ...importForm, commit: true }),
      });
      showToast("success", `${res.importedCount} slot berhasil diimpor ke database.`);
      setImportPreview(null);
      setImportForm({ ...importForm, rawContent: "" });
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan import.");
    }
  }

  async function handleGenerateToken(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/admin/tokens", {
        method: "POST",
        body: JSON.stringify(tokenForm),
      });
      setGeneratedTokens(res.tokens || []);
      showToast("success", `${(res.tokens || []).length} claim token berhasil diterbitkan & stok direservasi.`);
      setTokenForm({ ...tokenForm, verifiedPaymentRef: "", customerReference: "", notes: "" });
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal membuat token.");
    }
  }

  async function handleRevokeToken(tokenId: string) {
    const reason = window.prompt("Masukkan alasan pembatalan token:");
    if (!reason || reason.trim().length < 3) return;
    try {
      await apiFetch(`/api/admin/tokens/${tokenId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      showToast("success", "Token dibatalkan dan reservasi stok dilepaskan.");
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal membatalkan token.");
    }
  }

  async function handleReplaceLostToken(tokenId: string) {
    const reason = window.prompt("Masukkan alasan penerbitan ulang token yang hilang:");
    if (!reason || reason.trim().length < 3) return;
    try {
      const res = await apiFetch(`/api/admin/tokens/${tokenId}/replace`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setGeneratedTokens([res.token]);
      showToast("success", "Token lama dicabut & token pengganti baru diterbitkan.");
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menerbitkan ulang token.");
    }
  }

  async function handleCompleteActivation(claimId: string, status: "COMPLETED" | "FAILED") {
    const proof = window.prompt(
      status === "COMPLETED"
        ? "Masukkan bukti/referensi undangan resmi ChatGPT yang telah dikirim:"
        : "Masukkan alasan kegagalan aktivasi:"
    );
    if (!proof || proof.trim().length < 3) return;
    try {
      await apiFetch(`/api/admin/claims/${claimId}/activate`, {
        method: "POST",
        body: JSON.stringify({ status, activationProof: proof.trim() }),
      });
      showToast("success", `Status aktivasi diperbarui menjadi ${status}.`);
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal memperbarui aktivasi.");
    }
  }

  async function copyClaimLink(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  return (
    <div className="min-h-screen flex bg-[var(--bg-page)] text-[var(--text-primary)]">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#091326] text-slate-200 border-r border-slate-800 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          mobileNavOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-[#1d6cff] flex items-center justify-center font-bold text-white shadow-lg shadow-blue-600/25">
              HD
            </div>
            <div>
              <div className="text-sm font-bold text-white">HOME DIGITAL</div>
              <div className="text-[11px] text-slate-400">ChatGPT Claim Center</div>
            </div>
          </div>
          <button
            type="button"
            className="lg:hidden text-slate-400 hover:text-white"
            onClick={() => setMobileNavOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {MENU_ITEMS.map((item) => {
            if (item.id === "notifications" && !telegramEnabled) return null;
            const Icon = item.icon;
            const active = activeMenu === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveMenu(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                  active
                    ? "bg-[#1d6cff] text-white shadow-md shadow-blue-600/25"
                    : "text-slate-300 hover:bg-slate-800/70 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs">
          <div className="font-semibold text-white truncate">{initialAdmin.name}</div>
          <div className="text-slate-400 truncate">{initialAdmin.roleName}</div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 py-1.5 text-slate-200 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? "Light" : "Dark"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 py-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="lg:hidden p-1.5 rounded-lg border border-[var(--border-subtle)]"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold">
              {MENU_ITEMS.find((m) => m.id === activeMenu)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="hidden sm:inline">Timezone: Asia/Jakarta (WIB)</span>
            <button
              type="button"
              onClick={refreshActiveTab}
              className="hd-btn-secondary inline-flex items-center gap-1.5 !py-1.5 !px-3 !text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </header>

        {toast && (
          <div
            className={`mx-4 sm:mx-6 mt-4 rounded-lg px-4 py-2.5 text-xs font-medium border ${
              toast.type === "success"
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
                : "bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/30"
            }`}
          >
            {toast.text}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 space-y-6 overflow-x-hidden">
          {/* 1. OVERVIEW */}
          {activeMenu === "overview" && overview && (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-3">
                {initialAdmin.permissions.includes("inventory:write") && (
                  <button className="hd-btn-primary" onClick={() => setActiveMenu("inventory")}>Tambah Stok</button>
                )}
                {initialAdmin.permissions.includes("tokens:write") && (
                  <button className="hd-btn-primary" onClick={() => setActiveMenu("tokens")}>Generate Token</button>
                )}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: "Stok Tersedia", val: overview.kpis.stockAvailable, tone: "text-emerald-500" },
                  { label: "Stok Reservasi", val: overview.kpis.stockReserved, tone: "text-amber-500" },
                  { label: "Stok Terpakai", val: overview.kpis.stockClaimed, tone: "text-blue-500" },
                  { label: "Token Aktif", val: overview.kpis.tokensActive, tone: "text-sky-500" },
                  { label: "Token Kedaluwarsa", val: overview.kpis.tokensExpired, tone: "text-slate-400" },
                  { label: "Klaim Berhasil", val: overview.kpis.claimsSucceeded, tone: "text-emerald-500" },
                  { label: "Klaim Gagal", val: overview.kpis.claimsFailed, tone: "text-rose-500" },
                  { label: "Menunggu Aktivasi", val: overview.kpis.pendingActivations, tone: "text-amber-500" },
                ].map((kpi) => (
                  <div key={kpi.label} className="hd-card p-4">
                    <div className="text-xs text-[var(--text-secondary)]">{kpi.label}</div>
                    <div className={`mt-1 text-2xl font-bold ${kpi.tone}`}>{kpi.val}</div>
                  </div>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-6">
                <div className="hd-card p-5">
                  <h2 className="text-sm font-bold mb-3">Klaim Terbaru</h2>
                  {overview.recentClaims?.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">Belum ada transaksi klaim.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {overview.recentClaims?.map((c: any) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between text-xs border-b border-[var(--border-subtle)] pb-2 last:border-0"
                        >
                          <div>
                            <div className="font-mono font-semibold">{c.claimReference}</div>
                            <div className="text-[var(--text-secondary)]">
                              {c.claimToken?.product?.name} • {formatWib(c.claimedAt)}
                            </div>
                          </div>
                          <StatusBadge status={c.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="hd-card p-5">
                  <h2 className="text-sm font-bold mb-3">Aktivitas Audit Terbaru</h2>
                  <div className="space-y-2.5">
                    {overview.recentAuditLogs?.map((log: any) => (
                      <div
                        key={log.id}
                        className="flex items-center justify-between text-xs border-b border-[var(--border-subtle)] pb-2 last:border-0"
                      >
                        <div>
                          <div className="font-semibold">{log.action}</div>
                          <div className="text-[var(--text-secondary)]">
                            {log.actorLabel} • {log.entityType}
                          </div>
                        </div>
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          {formatWib(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. PRODUCT CONFIGURATION */}
          {activeMenu === "products" && (
            <div className="grid lg:grid-cols-3 gap-6">
              <form onSubmit={handleCreateProduct} className="hd-card p-5 space-y-3">
                <h2 className="text-sm font-bold">Tambah Konfigurasi Produk ChatGPT</h2>
                <input
                  className="hd-input"
                  placeholder="Kode Produk (mis. CHATGPT-TEAM-1M)"
                  value={newProduct.code}
                  onChange={(e) => setNewProduct({ ...newProduct, code: e.target.value.toUpperCase() })}
                  required
                />
                <input
                  className="hd-input"
                  placeholder="Nama Produk"
                  value={newProduct.name}
                  onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                  required
                />
                <select
                  className="hd-input"
                  value={newProduct.activationMode}
                  onChange={(e) => setNewProduct({ ...newProduct, activationMode: e.target.value })}
                >
                  <option value="ADMIN_ASSISTED">ADMIN_ASSISTED (Undangan Resmi via Admin)</option>
                  <option value="SELF_SERVICE">SELF_SERVICE (Direct Claim — Kode/Tautan Penukaran Resmi)</option>
                </select>
                <textarea
                  className="hd-input min-h-20"
                  placeholder="Panduan aktivasi resmi untuk pelanggan"
                  value={newProduct.activationInstructions}
                  onChange={(e) =>
                    setNewProduct({ ...newProduct, activationInstructions: e.target.value })
                  }
                  required
                />
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] text-[var(--text-secondary)]">Garansi (Hari)</label>
                    <input
                      type="number"
                      className="hd-input"
                      value={newProduct.warrantyDays}
                      onChange={(e) =>
                        setNewProduct({ ...newProduct, warrantyDays: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--text-secondary)]">Max Slot</label>
                    <input
                      type="number"
                      className="hd-input"
                      value={newProduct.maxSlotsPerToken}
                      onChange={(e) =>
                        setNewProduct({ ...newProduct, maxSlotsPerToken: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--text-secondary)]">Min Stok</label>
                    <input
                      type="number"
                      className="hd-input"
                      value={newProduct.lowStockThreshold}
                      onChange={(e) =>
                        setNewProduct({ ...newProduct, lowStockThreshold: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
                <button type="submit" className="hd-btn-primary w-full">
                  Simpan Produk
                </button>
              </form>

              <div className="lg:col-span-2 hd-card p-5 overflow-x-auto">
                <h2 className="text-sm font-bold mb-3">Daftar Produk Aktif</h2>
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="py-2 pr-3">Produk</th>
                      <th className="py-2 pr-3">Mode</th>
                      <th className="py-2 pr-3">Tersedia</th>
                      <th className="py-2 pr-3">Reservasi</th>
                      <th className="py-2">Terpakai</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p) => (
                      <tr key={p.id} className="border-b border-[var(--border-subtle)] last:border-0">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{p.name}</div>
                          <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                            {p.code} • Garansi {p.warrantyDays} hari
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <StatusBadge status={p.activationMode} />
                        </td>
                        <td className="py-2.5 pr-3 font-bold text-emerald-500">
                          {p.stockStats?.available ?? 0}
                        </td>
                        <td className="py-2.5 pr-3 text-amber-500">{p.stockStats?.reserved ?? 0}</td>
                        <td className="py-2.5 text-blue-500">{p.stockStats?.claimed ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. INVENTORY MANAGEMENT */}
          {activeMenu === "inventory" && (
            <div className="space-y-6">
              <div className="grid lg:grid-cols-2 gap-6">
                <form onSubmit={handleAddManualSlot} className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">Input Stok Manual (Hak Akses Individual)</h2>
                  <select
                    className="hd-input"
                    value={manualSlot.productId}
                    onChange={(e) => setManualSlot({ ...manualSlot, productId: e.target.value })}
                    required
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      className="hd-input"
                      placeholder="Referensi Sumber (mis. PO-2026-01)"
                      value={manualSlot.sourceReference}
                      onChange={(e) =>
                        setManualSlot({ ...manualSlot, sourceReference: e.target.value })
                      }
                      required
                    />
                    <input
                      type="number"
                      min={1}
                      max={500}
                      className="hd-input"
                      placeholder="Jumlah Slot Sah (1-500)"
                      value={manualSlot.slotCount}
                      onChange={(e) =>
                        setManualSlot({ ...manualSlot, slotCount: Number(e.target.value) })
                      }
                    />
                  </div>
                  <input
                    className="hd-input"
                    placeholder="Kode / Referensi Hak Akses Unik (mis. SEAT-BATCH-001)"
                    value={manualSlot.entitlementCode}
                    onChange={(e) =>
                      setManualSlot({ ...manualSlot, entitlementCode: e.target.value })
                    }
                    required
                  />
                  <input
                    className="hd-input"
                    placeholder="Payload Aktivasi Resmi (Tautan Undangan / Voucher Resmi)"
                    value={manualSlot.fulfillmentPayload}
                    onChange={(e) =>
                      setManualSlot({ ...manualSlot, fulfillmentPayload: e.target.value })
                    }
                    required
                  />
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      type="datetime-local"
                      className="hd-input"
                      value={manualSlot.expiresAt}
                      onChange={(e) => setManualSlot({ ...manualSlot, expiresAt: e.target.value })}
                    />
                    <input
                      className="hd-input"
                      placeholder="Catatan internal"
                      value={manualSlot.internalNotes}
                      onChange={(e) =>
                        setManualSlot({ ...manualSlot, internalNotes: e.target.value })
                      }
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={manualSlot.allowDuplicateReference}
                      onChange={(e) =>
                        setManualSlot({ ...manualSlot, allowDuplicateReference: e.target.checked })
                      }
                    />
                    <span>Izinkan referensi sama dengan batch sebelumnya (setiap slot tetap ID unik)</span>
                  </label>
                  <button type="submit" className="hd-btn-primary w-full">
                    Tambah Stok Manual
                  </button>
                </form>

                <div className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">Bulk Import (Multiline / CSV / TXT) + Preview</h2>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <select
                      className="hd-input"
                      value={importForm.productId}
                      onChange={(e) => setImportForm({ ...importForm, productId: e.target.value })}
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="hd-input"
                      value={importForm.format}
                      onChange={(e) =>
                        setImportForm({ ...importForm, format: e.target.value as any })
                      }
                    >
                      <option value="MULTILINE">MULTILINE (Otomatis deteksi | terstruktur)</option>
                      <option value="PIPE_STRUCTURED">TERSTRUKTUR (Email | Kode Aktivasi | Link atau teks panduan | Keterangan)</option>
                      <option value="CSV">CSV (code,payload,source,expiresAt)</option>
                      <option value="TXT">TXT (1 baris = 1 hak akses)</option>
                    </select>
                  </div>
                  <textarea
                    className="hd-input min-h-28 font-mono text-xs"
                    placeholder={"member1@domain.id | INVITE-CODE-001 | https://support.homedigital.id/guide | Paket 1 Bulan\nmember2@domain.id | INVITE-CODE-002 | Buka menu Aktivasi"}
                    value={importForm.rawContent}
                    onChange={(e) => setImportForm({ ...importForm, rawContent: e.target.value })}
                  />
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={importForm.allowDuplicateLines}
                      onChange={(e) =>
                        setImportForm({ ...importForm, allowDuplicateLines: e.target.checked })
                      }
                    />
                    <span>
                      Izinkan baris duplikat (setiap baris dihitung 1 slot individual dengan ID unik)
                    </span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handlePreviewImport}
                      className="hd-btn-secondary flex-1"
                    >
                      Preview & Validasi
                    </button>
                    <button
                      type="button"
                      disabled={!importPreview || importPreview.summary?.validCount === 0}
                      onClick={handleCommitImport}
                      className="hd-btn-primary flex-1"
                    >
                      Simpan Baris Valid
                    </button>
                  </div>
                  {importPreview && (
                    <div className="rounded-lg bg-[var(--bg-surface-muted)] p-3 text-xs space-y-1.5 max-h-40 overflow-y-auto">
                      <div className="font-semibold">
                        Total: {importPreview.summary.totalLines} | Valid:{" "}
                        <span className="text-emerald-500">{importPreview.summary.validCount}</span>{" "}
                        | Invalid/Duplikat:{" "}
                        <span className="text-rose-500">{importPreview.summary.invalidCount}</span>
                      </div>
                      {importPreview.rows.map((r: any) => (
                        <div key={r.lineNumber} className="flex justify-between gap-2">
                          <span className="font-mono truncate">
                            L{r.lineNumber}:{" "}
                            {r.structured
                              ? `${r.structured.email} | ${r.structured.accessCode} | ${r.structured.supportLink}${r.structured.notes ? ` | ${r.structured.notes}` : ""}`
                              : r.entitlementCode}
                          </span>
                          <span className={r.valid ? "text-emerald-500 shrink-0" : "text-rose-500 shrink-0"}>
                            {r.valid ? "VALID" : r.errors.join(", ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="hd-card p-5 space-y-3 overflow-x-auto">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">Daftar Slot Inventaris ({inventory.total})</h2>
                  <div className="flex gap-2">
                    <input
                      className="hd-input !w-48"
                      placeholder="Cari kode slot / sumber..."
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                    />
                    <select
                      className="hd-input !w-36"
                      value={invStatus}
                      onChange={(e) => setInvStatus(e.target.value)}
                    >
                      <option value="">Semua Status</option>
                      {["AVAILABLE", "RESERVED", "CLAIMED", "EXPIRED", "DISABLED", "REPLACED"].map(
                        (s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        )
                      )}
                    </select>
                    <button type="button" onClick={refreshActiveTab} className="hd-btn-secondary">
                      Filter
                    </button>
                  </div>
                </div>
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="py-2 pr-3">Slot ID</th>
                      <th className="py-2 pr-3">Produk</th>
                      <th className="py-2 pr-3">Sumber</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Kedaluwarsa</th>
                      <th className="py-2">Dibuat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.items.map((slot: any) => (
                      <tr key={slot.id} className="border-b border-[var(--border-subtle)] last:border-0">
                        <td className="py-2 pr-3 font-mono font-semibold">{slot.slotCode}</td>
                        <td className="py-2 pr-3">{slot.product?.name}</td>
                        <td className="py-2 pr-3">{slot.sourceReference}</td>
                        <td className="py-2 pr-3">
                          <StatusBadge status={slot.status} />
                        </td>
                        <td className="py-2 pr-3">{formatWib(slot.expiresAt)}</td>
                        <td className="py-2">{formatWib(slot.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. CLAIM TOKEN MANAGEMENT */}
          {activeMenu === "tokens" && (
            <div className="space-y-6">
              <div className="grid lg:grid-cols-3 gap-6">
                <form onSubmit={handleGenerateToken} className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">Generate Claim Token (Satuan / Massal)</h2>
                  <select
                    className="hd-input"
                    value={tokenForm.productId}
                    onChange={(e) => setTokenForm({ ...tokenForm, productId: e.target.value })}
                    required
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Stok: {p.stockStats?.available ?? 0})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] text-[var(--text-secondary)]">Jml Token</label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        className="hd-input"
                        value={tokenForm.quantity}
                        onChange={(e) =>
                          setTokenForm({ ...tokenForm, quantity: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[var(--text-secondary)]">Slot/Token</label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        className="hd-input"
                        value={tokenForm.slotCount}
                        onChange={(e) =>
                          setTokenForm({ ...tokenForm, slotCount: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[var(--text-secondary)]">TTL (Jam)</label>
                      <input
                        type="number"
                        min={1}
                        max={720}
                        className="hd-input"
                        value={tokenForm.ttlHours}
                        onChange={(e) =>
                          setTokenForm({ ...tokenForm, ttlHours: Number(e.target.value) })
                        }
                      />
                    </div>
                  </div>
                  <input
                    className="hd-input"
                    placeholder="Ref Pembayaran Terverifikasi (Wajib)"
                    value={tokenForm.verifiedPaymentRef}
                    onChange={(e) =>
                      setTokenForm({ ...tokenForm, verifiedPaymentRef: e.target.value })
                    }
                    required
                  />
                  <input
                    className="hd-input"
                    placeholder="Referensi Pelanggan (Opsional)"
                    value={tokenForm.customerReference}
                    onChange={(e) =>
                      setTokenForm({ ...tokenForm, customerReference: e.target.value })
                    }
                  />
                  <button type="submit" className="hd-btn-primary w-full">
                    Terbitkan Token & Reservasi Stok
                  </button>
                </form>

                <div className="lg:col-span-2 hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">
                    Token Baru Diterbitkan (Ditampilkan Sekali Saja)
                  </h2>
                  {generatedTokens.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">
                      Token asli hanya ditampilkan sekali saat diterbitkan karena sistem hanya
                      menyimpan hash SHA-256 di database.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto">
                      {generatedTokens.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-lg bg-[var(--bg-surface-muted)] border border-[var(--border-subtle)] p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold">
                              {t.productName} ({t.slotCount} slot) • {t.verifiedPaymentRef}
                            </div>
                            <div className="font-mono text-blue-500 break-all mt-0.5">
                              {t.claimUrl}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyClaimLink(t.id, t.claimUrl)}
                            className="hd-btn-secondary shrink-0 inline-flex items-center gap-1"
                          >
                            {copiedId === t.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Salin
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="hd-card p-5 space-y-3 overflow-x-auto">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">Daftar Claim Token ({tokens.total})</h2>
                  <div className="flex gap-2">
                    <input
                      className="hd-input !w-48"
                      placeholder="Cari prefix / ref bayar..."
                      value={tokenSearch}
                      onChange={(e) => setTokenSearch(e.target.value)}
                    />
                    <select
                      className="hd-input !w-32"
                      value={tokenStatus}
                      onChange={(e) => setTokenStatus(e.target.value)}
                    >
                      <option value="">Semua</option>
                      {["ACTIVE", "CLAIMED", "EXPIRED", "REVOKED"].map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={refreshActiveTab} className="hd-btn-secondary">
                      Filter
                    </button>
                  </div>
                </div>
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="py-2 pr-3">Prefix</th>
                      <th className="py-2 pr-3">Produk</th>
                      <th className="py-2 pr-3">Ref Bayar</th>
                      <th className="py-2 pr-3">Slot</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Kedaluwarsa</th>
                      <th className="py-2">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tokens.items.map((t: any) => (
                      <tr key={t.id} className="border-b border-[var(--border-subtle)] last:border-0">
                        <td className="py-2 pr-3 font-mono">{t.tokenPrefix}...</td>
                        <td className="py-2 pr-3">{t.product?.name}</td>
                        <td className="py-2 pr-3">{t.verifiedPaymentRef}</td>
                        <td className="py-2 pr-3">{t.slotCount}</td>
                        <td className="py-2 pr-3">
                          <StatusBadge status={t.status} />
                        </td>
                        <td className="py-2 pr-3">{formatWib(t.expiresAt)}</td>
                        <td className="py-2 flex gap-1.5">
                          {t.status === "ACTIVE" && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleReplaceLostToken(t.id)}
                                className="px-2 py-1 rounded bg-blue-500/15 text-blue-500 hover:bg-blue-500/25 cursor-pointer"
                              >
                                Ganti Hilang
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeToken(t.id)}
                                className="px-2 py-1 rounded bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer"
                              >
                                Batalkan
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. CUSTOMER CLAIMS */}
          {activeMenu === "claims" && (
            <div className="hd-card p-5 space-y-4 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold">Riwayat Klaim Pelanggan ({claims.total})</h2>
                <div className="flex gap-2">
                  <input
                    className="hd-input !w-52"
                    placeholder="Cari ref klaim / email / bayar..."
                    value={claimSearch}
                    onChange={(e) => setClaimSearch(e.target.value)}
                  />
                  <button type="button" onClick={refreshActiveTab} className="hd-btn-secondary">
                    Cari
                  </button>
                  <a
                    href="/api/admin/claims/export"
                    className="hd-btn-primary inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV Aman
                  </a>
                </div>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2 pr-3">Ref Klaim</th>
                    <th className="py-2 pr-3">Produk</th>
                    <th className="py-2 pr-3">Email Aktivasi</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Waktu Klaim</th>
                    <th className="py-2">Aksi Aktivasi</th>
                  </tr>
                </thead>
                <tbody>
                  {claims.items.map((c: any) => (
                    <tr key={c.id} className="border-b border-[var(--border-subtle)] last:border-0">
                      <td className="py-2.5 pr-3 font-mono font-semibold">{c.claimReference}</td>
                      <td className="py-2.5 pr-3">{c.claimToken?.product?.name}</td>
                      <td className="py-2.5 pr-3">{c.customerEmail || "-"}</td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="py-2.5 pr-3">{formatWib(c.claimedAt)}</td>
                      <td className="py-2.5 flex gap-1.5">
                        {c.status === "PENDING_ACTIVATION" && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCompleteActivation(c.id, "COMPLETED")}
                              className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25 cursor-pointer"
                            >
                              Tandai Aktif
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCompleteActivation(c.id, "FAILED")}
                              className="px-2 py-1 rounded bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer"
                            >
                              Tandai Gagal
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 6. RESERVATION MANAGEMENT */}
          {activeMenu === "reservations" && (
            <div className="hd-card p-5 space-y-4 overflow-x-auto">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold">Reservasi Stok ({reservations.total})</h2>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch("/api/admin/reservations", { method: "POST" });
                    showToast(
                      "success",
                      `Sweep selesai: ${res.expiredTokens} token kedaluwarsa, ${res.releasedSlots} slot dilepaskan.`
                    );
                    await refreshActiveTab();
                  }}
                  className="hd-btn-primary"
                >
                  Lepaskan Reservasi Kedaluwarsa
                </button>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="py-2 pr-3">Slot</th>
                    <th className="py-2 pr-3">Produk</th>
                    <th className="py-2 pr-3">Token</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Direservasi</th>
                    <th className="py-2">Kedaluwarsa</th>
                  </tr>
                </thead>
                <tbody>
                  {reservations.items.map((r: any) => (
                    <tr key={r.id} className="border-b border-[var(--border-subtle)] last:border-0">
                      <td className="py-2 pr-3 font-mono">{r.inventorySlot?.slotCode}</td>
                      <td className="py-2 pr-3">{r.inventorySlot?.product?.name}</td>
                      <td className="py-2 pr-3 font-mono">{r.claimToken?.tokenPrefix}...</td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="py-2 pr-3">{formatWib(r.reservedAt)}</td>
                      <td className="py-2">{formatWib(r.expiresAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 7-12. EXTRA MODULES */}
          {activeMenu === "warranty" && (
            <WarrantyPanel apiFetch={apiFetch} showToast={showToast} />
          )}
          {activeMenu === "admins" && (
            <AdminsPanel apiFetch={apiFetch} showToast={showToast} currentAdmin={initialAdmin} telegramEnabled={telegramEnabled} />
          )}
          {activeMenu === "notifications" && (
            <NotificationsPanel apiFetch={apiFetch} showToast={showToast} />
          )}
          {activeMenu === "audit" && <AuditLogsPanel apiFetch={apiFetch} showToast={showToast} />}
          {activeMenu === "health" && (
            <SystemHealthPanel apiFetch={apiFetch} showToast={showToast} />
          )}
          {activeMenu === "settings" && (
            <SettingsPanel apiFetch={apiFetch} showToast={showToast} />
          )}
        </main>
      </div>
    </div>
  );
}
