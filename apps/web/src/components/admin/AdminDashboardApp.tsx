"use client";

import BrandHeader from "@/components/BrandHeader";
import { useState, useEffect, useCallback, useRef, Fragment } from "react";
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
  { id: "overview", label: "Ringkasan", icon: LayoutDashboard },
  { id: "products", label: "Produk", icon: Package },
  { id: "inventory", label: "Stok", icon: Boxes },
  { id: "tokens", label: "Token Klaim", icon: KeyRound },
  { id: "claims", label: "Klaim Pelanggan", icon: ClipboardCheck },
  { id: "reservations", label: "Reservasi", icon: BookmarkCheck },
  { id: "warranty", label: "Garansi", icon: ShieldAlert },
  { id: "admins", label: "Akun Admin", icon: Users },
  { id: "notifications", label: "Notifikasi", icon: Bell },
  { id: "audit", label: "Log Aktivitas", icon: FileSearch },
  { id: "health", label: "Status Sistem", icon: Activity },
  { id: "settings", label: "Pengaturan", icon: Settings },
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

export default function AdminDashboardApp({ initialAdmin }: { initialAdmin: AdminInfo }) {
  const router = useRouter();
  const [activeMenu, setActiveMenu] = useState<MenuId>("overview");
  const [darkMode, setDarkMode] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Shared state
  const [overview, setOverview] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const activeProducts = products.filter((product) => product.isActive);
  const [showArchivedProducts, setShowArchivedProducts] = useState(false);
  const [changingProductId, setChangingProductId] = useState<string | null>(null);
  const [inventory, setInventory] = useState<any>({ items: [], total: 0 });
  const [deletingSlotId, setDeletingSlotId] = useState<string | null>(null);
  const canManageInventory = initialAdmin.permissions.includes("inventory:write");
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
  const [newProduct, setNewProduct] = useState({ name: "", durationDays: "30" });
  const [productGuide, setProductGuide] = useState<{ id: string; name: string; text: string } | null>(null);
  const [productNameDraft, setProductNameDraft] = useState<{ id: string; name: string } | null>(null);
  const [savingProductGuide, setSavingProductGuide] = useState(false);

  const [manualSlot, setManualSlot] = useState({
    productId: "",
    email: "",
    accessCode: "",
    supportLink: "",
    notes: "",
  });
  const [savingSingleSlot, setSavingSingleSlot] = useState(false);

  const [importForm, setImportForm] = useState({
    productId: "",
    format: "MULTILINE" as "MULTILINE" | "PIPE_STRUCTURED" | "CSV" | "TXT",
    rawContent: "",
    defaultSourceReference: "BATCH_IMPORT",
    internalNotes: "",
    allowDuplicateLines: true,
  });
  const [preview, setImportPreview] = useState<{ form: typeof importForm; result: any } | null>(null);
  const importPreview = preview?.form === importForm ? preview.result : null;
  const previewRequest = useRef(0);
  const commitInFlight = useRef(false);
  const [committingImport, setCommittingImport] = useState(false);

  function editImportForm(next: typeof importForm) {
    previewRequest.current++;
    setImportPreview(null);
    setImportForm(next);
  }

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
    const items = data.items || [];
    setProducts(items);
    const active = items.filter((product: { isActive: boolean }) => product.isActive);
    const selectedId = (id: string) => id
      ? (active.some((product: { id: string }) => product.id === id) ? id : "")
      : active[0]?.id ?? "";
    setManualSlot((p) => p.productId === selectedId(p.productId) ? p : { ...p, productId: selectedId(p.productId) });
    setImportForm((p) => p.productId === selectedId(p.productId) ? p : { ...p, productId: selectedId(p.productId) });
    setTokenForm((p) => p.productId === selectedId(p.productId) ? p : { ...p, productId: selectedId(p.productId) });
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
        body: JSON.stringify({ name: newProduct.name, durationDays: Number(newProduct.durationDays) }),
      });
      showToast("success", "Produk berhasil ditambahkan.");
      setNewProduct({ name: "", durationDays: "30" });
      await loadProducts();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menambah produk.");
    }
  }

  async function handleSaveProductGuide(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!productGuide || savingProductGuide) return;
    setSavingProductGuide(true);
    try {
      const { item } = await apiFetch(`/api/admin/products/${productGuide.id}`, {
        method: "PATCH",
        body: JSON.stringify({ activationInstructions: productGuide.text }),
      });
      setProducts((current) => current.map((product) =>
        product.id === item.id ? { ...product, activationInstructions: item.activationInstructions } : product
      ));
      setProductGuide(null);
      showToast("success", "Panduan produk berhasil disimpan.");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan panduan produk.");
    } finally {
      setSavingProductGuide(false);
    }
  }

  async function handleProductArchive(product: { id: string; name: string; isActive: boolean }) {
    if (changingProductId) return;
    const archive = product.isActive;
    if (archive && !window.confirm(`Arsipkan "${product.name}"? Produk akan hilang dari pilihan stok dan token baru. Token yang sudah terbit tetap dapat dipakai sesuai status dan masa berlakunya.`)) return;
    setChangingProductId(product.id);
    try {
      await apiFetch(`/api/admin/products/${product.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !archive }),
      });
      setProducts((current) => current.map((item) =>
        item.id === product.id ? { ...item, isActive: !archive } : item
      ));
      if (archive) {
        if (productGuide?.id === product.id) setProductGuide(null);
        if (productNameDraft?.id === product.id) setProductNameDraft(null);
        if (manualSlot.productId === product.id) setManualSlot({ ...manualSlot, productId: "" });
        if (importForm.productId === product.id) editImportForm({ ...importForm, productId: "" });
        if (tokenForm.productId === product.id) setTokenForm({ ...tokenForm, productId: "" });
      }
      showToast("success", archive ? "Produk diarsipkan." : "Produk diaktifkan kembali.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Gagal mengubah status produk.");
    } finally {
      setChangingProductId(null);
    }
  }

  async function handleDeleteStock(slot: { id: string; slotCode: string; product?: { name: string } }) {
    if (deletingSlotId) return;
    const label = slot.product ? `${slot.product.name} · ${slot.slotCode}` : slot.slotCode;
    if (!window.confirm(`Hapus permanen stok "${label}"? Tindakan ini tidak bisa dibatalkan.`)) return;

    setDeletingSlotId(slot.id);
    try {
      await apiFetch(`/api/admin/inventory/${slot.id}`, { method: "DELETE" });
      previewRequest.current++;
      setImportPreview(null);
      showToast("success", "Stok dihapus permanen.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Gagal menghapus stok.");
    } finally {
      await refreshActiveTab();
      setDeletingSlotId(null);
    }
  }

  async function handleRenameProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!productNameDraft || changingProductId) return;
    const { id, name } = productNameDraft;
    setChangingProductId(id);
    try {
      const { item } = await apiFetch(`/api/admin/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      setProducts((current) => current.map((product) =>
        product.id === id ? { ...product, name: item.name } : product
      ));
      setGeneratedTokens((current) => current.map((token) =>
        token.productId === id ? { ...token, productName: item.name } : token
      ));
      setProductNameDraft(null);
      showToast("success", "Nama produk berhasil disimpan.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Gagal menyimpan nama produk.");
    } finally {
      setChangingProductId(null);
    }
  }

  async function handleDeleteProduct(product: { id: string; name: string }) {
    if (changingProductId || !window.confirm(`Hapus permanen "${product.name}"? Tindakan ini tidak bisa dibatalkan.`)) return;
    setChangingProductId(product.id);
    try {
      await apiFetch(`/api/admin/products/${product.id}`, { method: "DELETE" });
      setProducts((current) => current.filter((item) => item.id !== product.id));
      if (productGuide?.id === product.id) setProductGuide(null);
      if (productNameDraft?.id === product.id) setProductNameDraft(null);
      if (manualSlot.productId === product.id) setManualSlot({ ...manualSlot, productId: "" });
      if (importForm.productId === product.id) editImportForm({ ...importForm, productId: "" });
      if (tokenForm.productId === product.id) setTokenForm({ ...tokenForm, productId: "" });
      showToast("success", "Produk dihapus permanen.");
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "Gagal menghapus produk.");
    } finally {
      setChangingProductId(null);
    }
  }

  async function handleAddManualSlot(e: React.FormEvent) {
    e.preventDefault();
    if (savingSingleSlot) return;
    const fields = [manualSlot.email, manualSlot.accessCode, manualSlot.supportLink, manualSlot.notes];
    if (fields.some((field) => /[|\r\n]/.test(field))) {
      showToast("error", "Isi setiap kolom dalam satu baris tanpa tanda |.");
      return;
    }
    setSavingSingleSlot(true);
    try {
      await apiFetch("/api/admin/inventory/import", {
        method: "POST",
        body: JSON.stringify({
          productId: manualSlot.productId,
          format: "PIPE_STRUCTURED",
          rawContent: fields.join(" | "),
          defaultSourceReference: "INPUT_SATUAN",
          allowDuplicateLines: true,
          commit: true,
        }),
      });
      showToast("success", "1 slot stok berhasil disimpan.");
      setManualSlot((current) => current === manualSlot
        ? { ...current, email: "", accessCode: "", supportLink: "", notes: "" }
        : current);
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan slot.");
    } finally {
      setSavingSingleSlot(false);
    }
  }

  async function handlePreviewImport() {
    if (commitInFlight.current) return;
    const request = ++previewRequest.current;
    setImportPreview(null);
    try {
      const res = await apiFetch("/api/admin/inventory/import", {
        method: "POST",
        body: JSON.stringify({ ...importForm, commit: false }),
      });
      if (request !== previewRequest.current) return;
      setImportPreview({ form: importForm, result: res });
      showToast("success", `Preview selesai: ${res.summary.validCount} valid, ${res.summary.invalidCount} bermasalah.`);
    } catch (err) {
      if (request === previewRequest.current) {
        showToast("error", err instanceof Error ? err.message : "Gagal memproses preview.");
      }
    }
  }

  async function handleCommitImport() {
    if (commitInFlight.current || !preview || preview.form !== importForm || !importPreview.summary.validCount) return;
    commitInFlight.current = true;
    setCommittingImport(true);
    try {
      const res = await apiFetch("/api/admin/inventory/import", {
        method: "POST",
        body: JSON.stringify({ ...preview.form, commit: true }),
      });
      showToast("success", `${res.importedCount} slot berhasil diimpor ke database.`);
      setImportPreview(null);
      setImportForm((current) => current === preview.form ? { ...current, rawContent: "" } : current);
      await refreshActiveTab();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan import.");
    } finally {
      commitInFlight.current = false;
      setCommittingImport(false);
    }
  }

  async function handleGenerateToken(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/admin/tokens", {
        method: "POST",
        body: JSON.stringify({
          ...tokenForm,
          quantity: tokenForm.quantity || 1,
          slotCount: tokenForm.slotCount || 1,
          ttlHours: tokenForm.ttlHours || 24,
        }),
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
        ? "Masukkan bukti atau referensi undangan resmi yang telah dikirim:"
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
          <BrandHeader subtitle="Dashboard Admin" />
          <button
            type="button"
            className="lg:hidden text-slate-400 hover:text-white"
            onClick={() => setMobileNavOpen(false)}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Menu admin" className="flex-1 overflow-y-auto p-3 space-y-1">
          {MENU_ITEMS.map((item, index) => {
            const Icon = item.icon;
            const active = activeMenu === item.id;
            return (
              <Fragment key={item.id}>
                {(index === 0 || item.id === "admins") && (
                  <div className="px-3 pt-3 pb-1 text-[11px] font-semibold text-slate-400">
                    {index === 0 ? "Operasional" : "Administrasi"}
                  </div>
                )}
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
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
              </Fragment>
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
            <span className="hidden sm:inline">Waktu WIB</span>
            <button
              type="button"
              onClick={refreshActiveTab}
              className="hd-btn-secondary inline-flex items-center gap-1.5 !py-1.5 !px-3 !text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Muat Ulang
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
                  <button className="hd-btn-primary" onClick={() => setActiveMenu("tokens")}>Buat Token</button>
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
                <h2 className="text-sm font-bold">Tambah Produk</h2>
                <div className="space-y-1">
                  <label htmlFor="product-name" className="text-xs font-semibold">Nama Produk</label>
                  <input
                    id="product-name"
                    className="hd-input"
                    value={newProduct.name}
                    onChange={(e) => setNewProduct({ ...newProduct, name: e.target.value })}
                    minLength={3}
                    maxLength={160}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="product-duration" className="text-xs font-semibold">Durasi (hari)</label>
                  <input
                    id="product-duration"
                    type="number"
                    min={1}
                    step={1}
                    className="hd-input"
                    value={newProduct.durationDays}
                    onChange={(e) => setNewProduct({ ...newProduct, durationDays: e.target.value })}
                    required
                  />
                </div>
                <button type="submit" className="hd-btn-primary w-full">
                  Simpan Produk
                </button>
              </form>

              <div className="lg:col-span-2 hd-card p-5 overflow-x-auto">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">{showArchivedProducts ? "Produk Diarsipkan" : "Daftar Produk Aktif"}</h2>
                  <button type="button" className="hd-btn-secondary" onClick={() => {
                    setProductGuide(null);
                    setProductNameDraft(null);
                    setShowArchivedProducts(!showArchivedProducts);
                  }} disabled={savingProductGuide || !!changingProductId}>
                    {showArchivedProducts ? "Lihat Produk Aktif" : "Lihat Arsip"}
                  </button>
                </div>
                {productNameDraft && (
                  <form onSubmit={handleRenameProduct} className="mb-4 space-y-3 rounded-lg border border-[var(--border-subtle)] p-3">
                    <label htmlFor="rename-product" className="block text-sm font-semibold">Nama Produk Baru</label>
                    <input
                      id="rename-product"
                      className="hd-input"
                      value={productNameDraft.name}
                      onChange={(event) => setProductNameDraft({ ...productNameDraft, name: event.target.value })}
                      minLength={3}
                      maxLength={160}
                      required
                      disabled={!!changingProductId}
                    />
                    <div className="flex gap-2">
                      <button type="submit" className="hd-btn-primary" disabled={!!changingProductId}>Simpan Nama</button>
                      <button type="button" className="hd-btn-secondary" disabled={!!changingProductId}
                        onClick={() => setProductNameDraft(null)}>Batal</button>
                    </div>
                  </form>
                )}
                {productGuide && (
                  <form onSubmit={handleSaveProductGuide} className="mb-4 space-y-3 rounded-lg border border-[var(--border-subtle)] p-3">
                    <label htmlFor="product-guide" className="block text-sm font-semibold">
                      Langkah Penggunaan
                    </label>
                    <p className="text-xs text-[var(--text-secondary)]">{productGuide.name}</p>
                    <textarea
                      id="product-guide"
                      className="hd-input min-h-28"
                      rows={5}
                      value={productGuide.text}
                      onChange={(event) => setProductGuide({ ...productGuide, text: event.target.value })}
                      minLength={10}
                      maxLength={4000}
                      required
                      disabled={savingProductGuide}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" className="hd-btn-primary" disabled={savingProductGuide}>
                        {savingProductGuide ? "Menyimpan…" : "Simpan Panduan"}
                      </button>
                      <button type="button" className="hd-btn-secondary" disabled={savingProductGuide} onClick={() => setProductGuide(null)}>
                        Batal
                      </button>
                    </div>
                  </form>
                )}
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
                    {products.filter((p) => p.isActive === !showArchivedProducts).map((p) => (
                      <tr key={p.id} className="border-b border-[var(--border-subtle)] last:border-0">
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold">{p.name}</div>
                          {p.description && (
                            <div className="line-clamp-2 text-[11px] text-[var(--text-secondary)]">{p.description}</div>
                          )}
                          <div className="font-mono text-[11px] text-[var(--text-secondary)]">
                            {p.code} • Garansi {p.warrantyDays} hari
                          </div>
                          {initialAdmin.permissions.includes("products:write") && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {p.isActive && (
                                <button
                                  type="button"
                                  className="hd-btn-secondary"
                                  disabled={savingProductGuide || !!changingProductId}
                                  onClick={() => {
                                    setProductNameDraft(null);
                                    setProductGuide({ id: p.id, name: p.name, text: p.activationInstructions });
                                  }}
                                >
                                  Edit Panduan
                                </button>
                              )}
                              <button type="button" className="hd-btn-secondary"
                                disabled={!!changingProductId || savingProductGuide}
                                onClick={() => {
                                  setProductGuide(null);
                                  setProductNameDraft({ id: p.id, name: p.name });
                                }}>
                                Edit Nama
                              </button>
                              {p.canDelete && (
                                <button type="button" className="hd-btn-secondary !text-rose-400"
                                  disabled={!!changingProductId || savingProductGuide}
                                  onClick={() => void handleDeleteProduct(p)}>
                                  Hapus Permanen
                                </button>
                              )}
                              <button
                                type="button"
                                className="hd-btn-secondary"
                                disabled={!!changingProductId || savingProductGuide}
                                onClick={() => void handleProductArchive(p)}
                              >
                                {p.isActive ? "Arsipkan" : "Aktifkan Kembali"}
                              </button>
                              {!p.canDelete && (
                                <p className="w-full text-[11px] text-[var(--text-secondary)]">
                                  Produk sudah dipakai dan dapat diarsipkan.
                                </p>
                              )}
                            </div>
                          )}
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
                  <h2 className="text-sm font-bold">Tambah Stok Satuan</h2>
                  <select
                    aria-label="Produk untuk stok satuan"
                    className="hd-input"
                    value={manualSlot.productId}
                    onChange={(e) => setManualSlot({ ...manualSlot, productId: e.target.value })}
                    required
                  >
                    <option value="" disabled>Pilih produk</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                  {([
                    { key: "email", label: "Email Referensi", type: "email" },
                    { key: "accessCode", label: "Sandi Aktivasi", type: "text" },
                    { key: "supportLink", label: "Link Buat Kode", type: "text" },
                    { key: "notes", label: "Keterangan (opsional)", type: "text" },
                  ] as const).map(({ key, label, type }) => (
                    <label key={key} className="block text-xs font-semibold">
                      {label}
                      <input
                        className="hd-input mt-1"
                        type={type}
                        value={manualSlot[key]}
                        onChange={(e) => setManualSlot({ ...manualSlot, [key]: e.target.value })}
                        required={key !== "notes"}
                      />
                    </label>
                  ))}
                  <button type="submit" disabled={savingSingleSlot} className="hd-btn-primary w-full">
                    {savingSingleSlot ? "Menyimpan…" : "Simpan Stok"}
                  </button>
                </form>

                <div className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">Tambah Stok Massal</h2>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <select
                      className="hd-input"
                      value={importForm.productId}
                      onChange={(e) => editImportForm({ ...importForm, productId: e.target.value })}
                    >
                      <option value="" disabled>Pilih produk</option>
                      {activeProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Tempel daftar stok. Satu baris untuk satu slot: Email | Sandi Aktivasi | Link Buat Kode | Keterangan (opsional).
                  </p>
                  <textarea
                    aria-label="Daftar stok untuk diimpor"
                    className="hd-input min-h-28 font-mono text-xs"
                    placeholder={"member1@domain.id | SANDI-AKTIVASI-001 | https://support.homedigital.id/buat-kode | Paket 1 Bulan"}
                    value={importForm.rawContent}
                    onChange={(e) => editImportForm({ ...importForm, rawContent: e.target.value })}
                  />
                  <details className="rounded-lg border border-[var(--border-subtle)] px-3 py-2.5">
                    <summary className="cursor-pointer text-xs font-semibold">Opsi Lanjutan</summary>
                    <div className="mt-3 space-y-3">
                      <label className="block text-xs">Format stok</label>
                        <select
                          className="hd-input"
                          value={importForm.format}
                          onChange={(e) =>
                            editImportForm({ ...importForm, format: e.target.value as any })
                          }
                        >
                          <option value="MULTILINE">Deteksi otomatis</option>
                          <option value="PIPE_STRUCTURED">Format 4 kolom (dipisah |)</option>
                          <option value="CSV">CSV</option>
                          <option value="TXT">Teks, satu slot per baris</option>
                        </select>
                      <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={importForm.allowDuplicateLines}
                          onChange={(e) =>
                            editImportForm({ ...importForm, allowDuplicateLines: e.target.checked })
                          }
                        />
                        <span>
                          Izinkan baris duplikat (setiap baris dihitung 1 slot individual dengan ID unik)
                        </span>
                      </label>
                    </div>
                  </details>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handlePreviewImport}
                      disabled={committingImport || !importForm.productId}
                      className="hd-btn-secondary flex-1"
                    >
                      Periksa Stok
                    </button>
                    <button
                      type="button"
                      disabled={committingImport || !importPreview || importPreview.summary?.validCount === 0}
                      onClick={handleCommitImport}
                      className="hd-btn-primary flex-1"
                    >
                      Simpan Stok Valid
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
                  <h2 className="text-sm font-bold">Daftar Stok ({inventory.total})</h2>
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
                      {canManageInventory && <th className="py-2 pl-3">Aksi</th>}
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
                        {canManageInventory && (
                          <td className="py-2 pl-3">
                            {slot.canDelete && (
                              <button
                                type="button"
                                className="hd-btn-secondary !text-rose-400 whitespace-nowrap"
                                disabled={deletingSlotId !== null}
                                onClick={() => void handleDeleteStock(slot)}
                              >
                                {deletingSlotId === slot.id ? "Menghapus…" : "Hapus Stok"}
                              </button>
                            )}
                          </td>
                        )}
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
              <div className="grid gap-4 xl:grid-cols-2">
                <form onSubmit={handleGenerateToken} onInvalidCapture={(event) => {
                  const details = (event.target as HTMLElement).closest("details");
                  if (details) details.open = true;
                }} className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">Buat Token Klaim</h2>
                  <select
                    className="hd-input"
                    aria-label="Produk untuk token"
                    value={tokenForm.productId}
                    onChange={(e) => setTokenForm({ ...tokenForm, productId: e.target.value })}
                    required
                  >
                    <option value="" disabled>Pilih produk</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Stok: {p.stockStats?.available ?? 0})
                      </option>
                    ))}
                  </select>
                  <label htmlFor="payment-reference" className="block text-xs font-semibold">Nomor Order atau ID Pembayaran (Opsional)</label>
                  <input
                    className="hd-input"
                    id="payment-reference"
                    placeholder="Contoh INV-2026-001 atau 081234567890"
                    maxLength={160}
                    value={tokenForm.verifiedPaymentRef}
                    onChange={(e) =>
                      setTokenForm({ ...tokenForm, verifiedPaymentRef: e.target.value })
                    }
                  />
                  <p className="text-xs text-[var(--text-secondary)]">
                    {tokenForm.quantity || 1} token · {tokenForm.slotCount || 1} slot per token · berlaku {tokenForm.ttlHours || 24} jam
                  </p>
                  <details className="rounded-lg border border-[var(--border-subtle)] px-3 py-2.5">
                    <summary className="cursor-pointer text-xs font-semibold">Opsi Lanjutan</summary>
                    <div className="mt-3 space-y-3">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="text-[11px] text-[var(--text-secondary)]">Jumlah Token</label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            className="hd-input"
                            aria-label="Jumlah Token"
                            value={tokenForm.quantity || ""}
                            onChange={(e) =>
                              setTokenForm({ ...tokenForm, quantity: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-[var(--text-secondary)]">Slot per Token</label>
                          <input
                            type="number"
                            min={1}
                            max={20}
                            className="hd-input"
                            aria-label="Slot per Token"
                            value={tokenForm.slotCount || ""}
                            onChange={(e) =>
                              setTokenForm({ ...tokenForm, slotCount: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-[var(--text-secondary)]">Berlaku (jam)</label>
                          <input
                            type="number"
                            min={1}
                            max={720}
                            className="hd-input"
                            aria-label="Berlaku (jam)"
                            value={tokenForm.ttlHours || ""}
                            onChange={(e) =>
                              setTokenForm({ ...tokenForm, ttlHours: Number(e.target.value) })
                            }
                          />
                        </div>
                      </div>
                      <input
                        className="hd-input"
                        placeholder="Referensi Pelanggan (Opsional)"
                        value={tokenForm.customerReference}
                        onChange={(e) =>
                          setTokenForm({ ...tokenForm, customerReference: e.target.value })
                        }
                      />
                    </div>
                  </details>
                  <button type="submit" className="hd-btn-primary w-full">
                    Buat Token Klaim
                  </button>
                </form>

                <div className="hd-card p-5 space-y-3">
                  <h2 className="text-sm font-bold">
                    Tautan Klaim
                  </h2>
                  {generatedTokens.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)]">
                      Tautan muncul di sini setelah token dibuat.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto">
                      <p className="text-xs text-[var(--text-secondary)]">Salin tautan sebelum memuat ulang atau membuat token berikutnya.</p>
                      {generatedTokens.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-lg bg-[var(--bg-surface-muted)] border border-[var(--border-subtle)] p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold">
                              {t.productName} ({t.slotCount} slot){t.verifiedPaymentRef && ` • ${t.verifiedPaymentRef}`}
                            </div>
                            <div className="font-mono text-blue-500 break-all mt-0.5">
                              {t.claimUrl}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                            {t.rawToken && (
                              <button
                                type="button"
                                onClick={() => copyClaimLink(`${t.id}-code`, t.rawToken)}
                                className="hd-btn-secondary"
                              >
                                {copiedId === `${t.id}-code` ? "Kode Disalin" : "Salin Kode"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyClaimLink(t.id, t.claimUrl)}
                              className="hd-btn-secondary"
                            >
                              {copiedId === t.id ? "Tautan Disalin" : "Salin Tautan"}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="hd-card p-5 space-y-3 overflow-x-auto">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">Daftar Token ({tokens.total})</h2>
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
                        <td className="py-2 pr-3">{t.verifiedPaymentRef || "—"}</td>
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
            <AdminsPanel apiFetch={apiFetch} showToast={showToast} currentAdmin={initialAdmin} />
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
