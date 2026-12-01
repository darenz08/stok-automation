"use client";

import { useState, useEffect, useCallback } from "react";
import { AdminInfo, StatusBadge, formatWib } from "./AdminDashboardApp";

type ApiFetchFn = (url: string, options?: RequestInit) => Promise<any>;
type ToastFn = (type: "success" | "error", text: string) => void;

export function WarrantyPanel({ apiFetch, showToast }: { apiFetch: ApiFetchFn; showToast: ToastFn }) {
  const [history, setHistory] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [form, setForm] = useState({
    originalClaimId: "",
    issueCategory: "INVITE_EXPIRED",
    reason: "",
    externalProviderRevoked: false,
    externalProviderNote: "",
    replacementTtlHours: 24,
  });
  const [issuedLink, setIssuedLink] = useState("");

  const load = useCallback(async () => {
    try {
      const [w, c] = await Promise.all([
        apiFetch("/api/admin/warranty?page=1&pageSize=20"),
        apiFetch("/api/admin/claims?page=1&pageSize=50"),
      ]);
      setHistory(w.items || []);
      setClaims(c.items || []);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal memuat data garansi.");
    }
  }, [apiFetch, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/admin/warranty", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setIssuedLink(res.replacementToken?.claimUrl || "");
      showToast("success", "Penggantian garansi berhasil diterbitkan.");
      setForm({ ...form, reason: "", externalProviderNote: "" });
      await load();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menerbitkan penggantian.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-3 gap-6">
        <form onSubmit={handleIssue} className="hd-card p-5 space-y-3">
          <h2 className="text-sm font-bold">Proses Garansi & Penggantian Akses</h2>
          <select
            className="hd-input"
            value={form.originalClaimId}
            onChange={(e) => setForm({ ...form, originalClaimId: e.target.value })}
            required
          >
            <option value="">-- Pilih Klaim Lama --</option>
            {claims.map((c) => (
              <option key={c.id} value={c.id}>
                {c.claimReference} ({c.claimToken?.product?.code})
              </option>
            ))}
          </select>
          <select
            className="hd-input"
            value={form.issueCategory}
            onChange={(e) => setForm({ ...form, issueCategory: e.target.value })}
          >
            <option value="INVITE_EXPIRED">Undangan Kedaluwarsa</option>
            <option value="ACTIVATION_FAILED">Aktivasi Gagal</option>
            <option value="ENTITLEMENT_REVOKED">Hak Akses Dicabut</option>
            <option value="WRONG_SLOT_ASSIGNED">Salah Alokasi Slot</option>
            <option value="OTHER">Lainnya</option>
          </select>
          <textarea
            className="hd-input min-h-20"
            placeholder="Alasan penggantian garansi (wajib dicatat di audit log)"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            required
          />
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={form.externalProviderRevoked}
              onChange={(e) => setForm({ ...form, externalProviderRevoked: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              Akses pada penyedia eksternal sudah dicabut secara manual oleh admin (pembatalan lokal
              TIDAK otomatis mencabut akses eksternal).
            </span>
          </label>
          <input
            className="hd-input"
            placeholder="Catatan pencabutan eksternal (opsional)"
            value={form.externalProviderNote}
            onChange={(e) => setForm({ ...form, externalProviderNote: e.target.value })}
          />
          <button type="submit" className="hd-btn-primary w-full">
            Terbitkan Link Pengganti
          </button>
          {issuedLink && (
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs break-all">
              <div className="font-semibold text-emerald-500 mb-1">Link Pengganti (Sekali Tampil):</div>
              <div className="font-mono">{issuedLink}</div>
            </div>
          )}
        </form>

        <div className="lg:col-span-2 hd-card p-5 overflow-x-auto">
          <h2 className="text-sm font-bold mb-3">Riwayat Penggantian Garansi</h2>
          <table className="w-full text-xs text-left">
            <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="py-2 pr-3">Klaim Lama</th>
                <th className="py-2 pr-3">Token Pengganti</th>
                <th className="py-2 pr-3">Pencabutan</th>
                <th className="py-2 pr-3">Admin</th>
                <th className="py-2">Waktu</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-b border-[var(--border-subtle)] last:border-0">
                  <td className="py-2 pr-3 font-mono">{h.originalClaim?.claimReference}</td>
                  <td className="py-2 pr-3 font-mono">{h.replacementToken?.tokenPrefix}...</td>
                  <td className="py-2 pr-3">
                    Lokal: Ya | Eksternal: {h.externalProviderRevoked ? "Ya" : "Tidak"}
                  </td>
                  <td className="py-2 pr-3">{h.issuedByAdmin?.email || "-"}</td>
                  <td className="py-2">{formatWib(h.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AdminsPanel({
  apiFetch,
  showToast,
  currentAdmin,
  telegramEnabled,
}: {
  apiFetch: ApiFetchFn;
  showToast: ToastFn;
  currentAdmin: AdminInfo;
  telegramEnabled: boolean;
}) {
  const [data, setData] = useState<any>({ admins: [], roles: [], telegramAdmins: [] });
  const [newAdmin, setNewAdmin] = useState({
    email: "",
    name: "",
    password: "",
    roleCode: "OPERATIONS_ADMIN",
  });
  const [tgForm, setTgForm] = useState({
    telegramUserId: "",
    adminUserId: currentAdmin.id,
    displayLabel: "",
  });
  const [totpSetup, setTotpSetup] = useState<{ secretBase32: string; otpauthUri: string } | null>(
    null
  );
  const [totpCode, setTotpCode] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await apiFetch("/api/admin/admins"));
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal memuat administrator.");
    }
  }, [apiFetch, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className={telegramEnabled ? "grid lg:grid-cols-3 gap-6" : "grid lg:grid-cols-2 gap-6"}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiFetch("/api/admin/admins", {
                method: "POST",
                body: JSON.stringify(newAdmin),
              });
              showToast("success", "Administrator baru berhasil dibuat.");
              setNewAdmin({ email: "", name: "", password: "", roleCode: "OPERATIONS_ADMIN" });
              await load();
            } catch (err) {
              showToast("error", err instanceof Error ? err.message : "Gagal membuat admin.");
            }
          }}
          className="hd-card p-5 space-y-3"
        >
          <h2 className="text-sm font-bold">Tambah Administrator</h2>
          <input
            className="hd-input"
            placeholder="Nama Lengkap"
            value={newAdmin.name}
            onChange={(e) => setNewAdmin({ ...newAdmin, name: e.target.value })}
            required
          />
          <input
            type="email"
            className="hd-input"
            placeholder="Email"
            value={newAdmin.email}
            onChange={(e) => setNewAdmin({ ...newAdmin, email: e.target.value })}
            required
          />
          <input
            type="password"
            className="hd-input"
            placeholder="Password kuat (min 12 karakter)"
            value={newAdmin.password}
            onChange={(e) => setNewAdmin({ ...newAdmin, password: e.target.value })}
            required
          />
          <select
            className="hd-input"
            value={newAdmin.roleCode}
            onChange={(e) => setNewAdmin({ ...newAdmin, roleCode: e.target.value })}
          >
            {["SUPER_ADMIN", "OPERATIONS_ADMIN", "SUPPORT_ADMIN", "AUDITOR"].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button type="submit" className="hd-btn-primary w-full">
            Simpan Admin
          </button>
        </form>

        {telegramEnabled && <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiFetch("/api/admin/telegram-admins", {
                method: "POST",
                body: JSON.stringify({ ...tgForm, isActive: true }),
              });
              showToast("success", "Telegram User ID ditambahkan ke whitelist.");
              setTgForm({ ...tgForm, telegramUserId: "", displayLabel: "" });
              await load();
            } catch (err) {
              showToast("error", err instanceof Error ? err.message : "Gagal menambah whitelist.");
            }
          }}
          className="hd-card p-5 space-y-3"
        >
          <h2 className="text-sm font-bold">Whitelist Telegram Admin (Numeric ID)</h2>
          <input
            className="hd-input font-mono"
            placeholder="Telegram User ID (angka, bukan @username)"
            value={tgForm.telegramUserId}
            onChange={(e) => setTgForm({ ...tgForm, telegramUserId: e.target.value })}
            required
          />
          <input
            className="hd-input"
            placeholder="Label Admin Telegram"
            value={tgForm.displayLabel}
            onChange={(e) => setTgForm({ ...tgForm, displayLabel: e.target.value })}
            required
          />
          <select
            className="hd-input"
            value={tgForm.adminUserId}
            onChange={(e) => setTgForm({ ...tgForm, adminUserId: e.target.value })}
          >
            {data.admins.map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.email} ({a.role?.code})
              </option>
            ))}
          </select>
          <button type="submit" className="hd-btn-primary w-full">
            Simpan Whitelist Telegram
          </button>
        </form>}

        <div className="hd-card p-5 space-y-3">
          <h2 className="text-sm font-bold">Keamanan 2FA (TOTP Authenticator)</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Status akun Anda ({currentAdmin.email}):{" "}
            <strong>{currentAdmin.totpEnabled ? "AKTIF" : "BELUM AKTIF"}</strong>
          </p>
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch("/api/auth/2fa", { method: "POST" });
              setTotpSetup(res);
            }}
            className="hd-btn-secondary w-full"
          >
            Generate Secret 2FA Baru
          </button>
          {totpSetup && (
            <div className="space-y-2 text-xs">
              <div className="p-2.5 rounded bg-[var(--bg-surface-muted)] font-mono break-all">
                Secret: {totpSetup.secretBase32}
              </div>
              <input
                className="hd-input font-mono"
                placeholder="Masukkan 6 digit kode authenticator"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiFetch("/api/auth/2fa", {
                      method: "PUT",
                      body: JSON.stringify({ code: totpCode }),
                    });
                    showToast("success", "2FA TOTP berhasil diaktifkan!");
                    setTotpSetup(null);
                    setTotpCode("");
                  } catch (err) {
                    showToast("error", err instanceof Error ? err.message : "Kode 2FA tidak valid.");
                  }
                }}
                className="hd-btn-primary w-full"
              >
                Verifikasi & Aktifkan 2FA
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="hd-card p-5 overflow-x-auto">
        <h2 className="text-sm font-bold mb-3">Daftar Administrator</h2>
        <table className="w-full text-xs text-left">
          <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
            <tr>
              <th className="py-2 pr-3">Nama / Email</th>
              <th className="py-2 pr-3">Role</th>
              <th className="py-2 pr-3">2FA</th>
              <th className="py-2 pr-3">Login Terakhir</th>
              <th className="py-2">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {data.admins.map((a: any) => (
              <tr key={a.id} className="border-b border-[var(--border-subtle)] last:border-0">
                <td className="py-2 pr-3">
                  <div className="font-semibold">{a.name}</div>
                  <div className="text-[var(--text-secondary)]">{a.email}</div>
                </td>
                <td className="py-2 pr-3">{a.role?.code}</td>
                <td className="py-2 pr-3">{a.totpEnabled ? "Aktif" : "Nonaktif"}</td>
                <td className="py-2 pr-3">{formatWib(a.lastLoginAt)}</td>
                <td className="py-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch("/api/admin/admins", {
                        method: "POST",
                        body: JSON.stringify({ action: "REVOKE_SESSIONS", adminUserId: a.id }),
                      });
                      showToast("success", `Semua sesi untuk ${a.email} telah dicabut.`);
                    }}
                    className="px-2 py-1 rounded bg-rose-500/15 text-rose-500 cursor-pointer"
                  >
                    Cabut Sesi
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NotificationsPanel({ apiFetch, showToast }: { apiFetch: ApiFetchFn; showToast: ToastFn }) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    apiFetch("/api/admin/notifications?page=1&pageSize=30")
      .then((d) => setItems(d.items || []))
      .catch((e) => showToast("error", e.message));
  }, [apiFetch, showToast]);

  return (
    <div className="hd-card p-5 overflow-x-auto">
      <h2 className="text-sm font-bold mb-3">Notification Center (Transactional Outbox)</h2>
      <table className="w-full text-xs text-left">
        <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
          <tr>
            <th className="py-2 pr-3">Event</th>
            <th className="py-2 pr-3">Judul</th>
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Percobaan</th>
            <th className="py-2">Waktu</th>
          </tr>
        </thead>
        <tbody>
          {items.map((n) => (
            <tr key={n.id} className="border-b border-[var(--border-subtle)] last:border-0">
              <td className="py-2 pr-3 font-mono">{n.eventType}</td>
              <td className="py-2 pr-3">
                <div className="font-semibold">{n.title}</div>
                {n.lastError && <div className="text-rose-500">{n.lastError}</div>}
              </td>
              <td className="py-2 pr-3">
                <StatusBadge status={n.status} />
              </td>
              <td className="py-2 pr-3">{n.attempts} / {n.maxAttempts}</td>
              <td className="py-2">{formatWib(n.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditLogsPanel({ apiFetch, showToast }: { apiFetch: ApiFetchFn; showToast: ToastFn }) {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");

  const load = useCallback(() => {
    const qs = new URLSearchParams({ page: "1", pageSize: "40", ...(search ? { search } : {}) });
    apiFetch(`/api/admin/audit-logs?${qs}`)
      .then((d) => setItems(d.items || []))
      .catch((e) => showToast("error", e.message));
  }, [apiFetch, search, showToast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="hd-card p-5 space-y-3 overflow-x-auto">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">Audit Logs</h2>
        <div className="flex gap-2">
          <input
            className="hd-input !w-52"
            placeholder="Cari aksi / aktor..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" onClick={load} className="hd-btn-secondary">
            Cari
          </button>
        </div>
      </div>
      <table className="w-full text-xs text-left">
        <thead className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
          <tr>
            <th className="py-2 pr-3">Waktu (WIB)</th>
            <th className="py-2 pr-3">Aktor</th>
            <th className="py-2 pr-3">Aksi</th>
            <th className="py-2 pr-3">Entitas</th>
            <th className="py-2">Metadata</th>
          </tr>
        </thead>
        <tbody>
          {items.map((l) => (
            <tr key={l.id} className="border-b border-[var(--border-subtle)] last:border-0">
              <td className="py-2 pr-3 whitespace-nowrap">{formatWib(l.createdAt)}</td>
              <td className="py-2 pr-3">{l.actorLabel}</td>
              <td className="py-2 pr-3 font-mono font-semibold">{l.action}</td>
              <td className="py-2 pr-3">{l.entityType}</td>
              <td className="py-2 font-mono text-[11px] max-w-xs truncate">
                {JSON.stringify(l.metadata)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SystemHealthPanel({ apiFetch, showToast }: { apiFetch: ApiFetchFn; showToast: ToastFn }) {
  const [health, setHealth] = useState<any>(null);
  useEffect(() => {
    apiFetch("/api/admin/health")
      .then(setHealth)
      .catch((e) => showToast("error", e.message));
  }, [apiFetch, showToast]);

  if (!health) return <div className="hd-card p-5 text-xs">Memuat status sistem...</div>;

  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div className="hd-card p-4">
        <div className="text-xs text-[var(--text-secondary)]">Status Keseluruhan</div>
        <div className="mt-2">
          <StatusBadge status={health.status} />
        </div>
      </div>
      <div className="hd-card p-4">
        <div className="text-xs text-[var(--text-secondary)]">PostgreSQL Latency</div>
        <div className="mt-1 text-xl font-bold">{health.database.latencyMs} ms</div>
      </div>
      <div className="hd-card p-4">
        <div className="text-xs text-[var(--text-secondary)]">Memori Proses (RSS)</div>
        <div className="mt-1 text-xl font-bold">{health.memoryMb} MB</div>
      </div>
      <div className="hd-card p-4">
        <div className="text-xs text-[var(--text-secondary)]">Outbox Pending / Failed</div>
        <div className="mt-1 text-xl font-bold">
          {health.outbox.pendingNotifications} / {health.outbox.failedNotifications}
        </div>
      </div>
    </div>
  );
}

export function SettingsPanel({ apiFetch, showToast }: { apiFetch: ApiFetchFn; showToast: ToastFn }) {
  const [settings, setSettings] = useState<any[]>([]);
  useEffect(() => {
    apiFetch("/api/admin/settings")
      .then((d) => setSettings(d.items || []))
      .catch((e) => showToast("error", e.message));
  }, [apiFetch, showToast]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          settings: settings.map((s) => ({
            key: s.key,
            value: s.value,
            description: s.description,
          })),
        }),
      });
      setSettings(res.items || []);
      showToast("success", "Pengaturan sistem berhasil disimpan.");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Gagal menyimpan pengaturan.");
    }
  }

  return (
    <form onSubmit={handleSave} className="hd-card p-5 space-y-4 max-w-2xl">
      <h2 className="text-sm font-bold">System Settings</h2>
      {settings.map((s, idx) => (
        <div key={s.key} className="space-y-1">
          <label className="block text-xs font-semibold font-mono">{s.key}</label>
          <input
            className="hd-input"
            value={s.value}
            onChange={(e) => {
              const next = [...settings];
              next[idx] = { ...s, value: e.target.value };
              setSettings(next);
            }}
          />
          {s.description && (
            <p className="text-[11px] text-[var(--text-secondary)]">{s.description}</p>
          )}
        </div>
      ))}
      <button type="submit" className="hd-btn-primary">
        Simpan Pengaturan
      </button>
    </form>
  );
}
