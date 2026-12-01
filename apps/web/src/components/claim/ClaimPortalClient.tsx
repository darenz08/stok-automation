"use client";

import { useEffect, useState, useCallback } from "react";
import { getSupportHref } from "@/lib/support-link";
import {
  ShieldCheck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  Loader2,
  Mail,
} from "lucide-react";

interface LookupResponse {
  status:
    | "READY_TO_CLAIM"
    | "ALREADY_CLAIMED_AUTHORIZED"
    | "ALREADY_CLAIMED"
    | "EXPIRED"
    | "REVOKED"
    | "INVALID";
  product?: {
    name: string;
    description: string;
    activationMode: "SELF_SERVICE" | "ADMIN_ASSISTED";
    activationInstructions: string;
    warrantyDays: number;
  };
  slotCount?: number;
  expiresAt?: string;
  claimDetails?: {
    claimId: string;
    claimReference: string;
    status: string;
    claimedAt: string;
    warrantyExpiresAt: string | null;
    activationStatus: string | null;
    activationProof: string | null;
    fulfillmentItems: Array<{
      slotCode: string;
      payload: string;
      structured?: {
        version: "structured_v1";
        email: string;
        accessCode: string;
        supportLink: string;
        notes: string;
      };
    }>;
  };
}

type ClaimItem = NonNullable<LookupResponse["claimDetails"]>["fulfillmentItems"][number];

function stockFields(data: NonNullable<ClaimItem["structured"]>) {
  return [
    { key: "email", label: "Email / Referensi", value: data.email },
    { key: "code", label: "Kode Aktivasi Resmi", value: data.accessCode },
    { key: "support", label: "Support Link / Panduan", value: data.supportLink },
    ...(data.notes
      ? [{ key: "notes", label: "Keterangan", value: data.notes }]
      : []),
  ];
}

function formatWib(iso: string | null | undefined): string {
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

export default function ClaimPortalClient({ rawToken }: { rawToken: string }) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [lookup, setLookup] = useState<LookupResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => {
    if (typeof window !== "undefined" && window.crypto?.randomUUID) {
      return `claim-${window.crypto.randomUUID()}`;
    }
    return `claim-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  });

  const fetchLookup = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/claim/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: rawToken }),
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error?.message || "Gagal memeriksa token klaim.");
      } else {
        setLookup(data);
      }
    } catch {
      setErrorMsg("Tidak dapat terhubung ke server. Periksa koneksi internet Anda.");
    } finally {
      setLoading(false);
    }
  }, [rawToken]);

  useEffect(() => {
    fetchLookup();
  }, [fetchLookup]);

  async function handleRedeem(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg("");

    try {
      const res = await fetch("/api/claim/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: rawToken,
          idempotencyKey,
          ...(lookup?.product?.activationMode === "ADMIN_ASSISTED" ? { customerEmail: customerEmail.trim(), customerNote: customerNote.trim() } : {}),
        }),
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error?.message || "Proses klaim gagal.");
      } else {
        // Re-fetch read-only lookup using the newly issued authorized receipt cookie
        await fetchLookup();
      }
    } catch {
      setErrorMsg("Terjadi gangguan jaringan saat memproses klaim. Anda aman untuk mencoba kembali.");
    } finally {
      setSubmitting(false);
    }
  }

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  }

  return (
    <div className="min-h-screen bg-[#071124] text-slate-100 flex flex-col justify-between">
      <header className="border-b border-slate-800/80 bg-[#09152b]/90">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-[#1d6cff] flex items-center justify-center font-bold text-white">
              HD
            </div>
            <div>
              <div className="text-sm font-bold text-white">HOME DIGITAL</div>
              <div className="text-xs text-slate-400">ChatGPT Claim Center</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-blue-300 bg-blue-500/10 border border-blue-500/25 px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" />
            Protected Claim
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-xl rounded-2xl bg-[#0d1a33] border border-slate-800 p-6 sm:p-8 shadow-2xl">
          {loading ? (
            <div className="py-12 flex flex-col items-center gap-3 text-slate-300">
              <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
              <p className="text-sm">Memverifikasi token klaim secara aman...</p>
            </div>
          ) : errorMsg && !lookup ? (
            <div className="py-6 text-center space-y-3">
              <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
              <h2 className="text-lg font-semibold text-white">Gagal Memuat Token</h2>
              <p className="text-sm text-slate-300">{errorMsg}</p>
              <button
                type="button"
                onClick={() => fetchLookup()}
                className="inline-flex items-center justify-center rounded-lg bg-[#1d6cff] hover:bg-[#1456d4] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Coba Lagi
              </button>
            </div>
          ) : lookup?.status === "INVALID" ? (
            <div className="py-6 text-center space-y-3">
              <XCircle className="w-11 h-11 text-rose-400 mx-auto" />
              <h2 className="text-xl font-bold text-white">Token Klaim Tidak Valid</h2>
              <p className="text-sm text-slate-300">
                Tautan atau token klaim ini tidak ditemukan. Pastikan Anda menyalin tautan secara
                lengkap atau hubungi administrator HOME DIGITAL.
              </p>
            </div>
          ) : lookup?.status === "EXPIRED" ? (
            <div className="py-6 text-center space-y-3">
              <Clock className="w-11 h-11 text-amber-400 mx-auto" />
              <h2 className="text-xl font-bold text-white">Token Klaim Kedaluwarsa</h2>
              <p className="text-sm text-slate-300">
                Masa berlaku token untuk <strong>{lookup.product?.name}</strong> telah berakhir pada{" "}
                {formatWib(lookup.expiresAt)}. Silakan hubungi administrator HOME DIGITAL untuk
                penerbitan token baru.
              </p>
            </div>
          ) : lookup?.status === "REVOKED" ? (
            <div className="py-6 text-center space-y-3">
              <XCircle className="w-11 h-11 text-rose-400 mx-auto" />
              <h2 className="text-xl font-bold text-white">Token Klaim Dibatalkan</h2>
              <p className="text-sm text-slate-300">
                Token ini telah dibatalkan oleh administrator. Apabila ini adalah kesalahan, hubungi
                dukungan HOME DIGITAL dengan menyertakan referensi pembayaran Anda.
              </p>
            </div>
          ) : lookup?.status === "ALREADY_CLAIMED" ? (
            <div className="py-6 text-center space-y-3">
              <AlertTriangle className="w-11 h-11 text-amber-400 mx-auto" />
              <h2 className="text-xl font-bold text-white">Token Sudah Digunakan</h2>
              <p className="text-sm text-slate-300">
                Token klaim ini telah selesai digunakan pada perangkat/sesi lain. Demi keamanan,
                detail hak akses hanya dapat dibuka kembali pada sesi terotorisasi yang melakukan
                klaim.
              </p>
            </div>
          ) : lookup?.status === "READY_TO_CLAIM" && lookup.product ? (
            <div className="space-y-6">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Token Aktif & Stok Direservasi
                </span>
                <h1 className="mt-3 text-2xl font-bold text-white">{lookup.product.name}</h1>
                {lookup.product.description && (
                  <p className="mt-1.5 text-sm text-slate-300">{lookup.product.description}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#071124] border border-slate-800 p-4 text-xs">
                <div>
                  <div className="text-slate-400">Jumlah Slot Akses</div>
                  <div className="mt-0.5 text-sm font-semibold text-white">
                    {lookup.slotCount} Slot Individual
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Batas Waktu Klaim</div>
                  <div className="mt-0.5 text-sm font-semibold text-white">
                    {formatWib(lookup.expiresAt)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Mode Aktivasi</div>
                  <div className="mt-0.5 text-sm font-semibold text-blue-300">
                    {lookup.product.activationMode === "ADMIN_ASSISTED"
                      ? "Aktivasi Resmi via Admin"
                      : "Penukaran Resmi Mandiri"}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Masa Garansi</div>
                  <div className="mt-0.5 text-sm font-semibold text-white">
                    {lookup.product.warrantyDays} Hari
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-blue-950/30 border border-blue-900/50 p-4 text-xs text-slate-300 whitespace-pre-line">
                <div className="font-semibold text-blue-300 mb-1.5">Panduan Aktivasi Resmi:</div>
                {lookup.product.activationInstructions}
              </div>

              <form onSubmit={handleRedeem} className="space-y-4">
                {lookup.product.activationMode === "ADMIN_ASSISTED" && (
                  <>
                    <div>
                      <label
                        htmlFor="customer-email"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5"
                      >
                        Email Akun ChatGPT Anda (Wajib)
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                        <input
                          id="customer-email"
                          type="email"
                          required
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          placeholder="nama@email.com"
                          className="w-full rounded-lg bg-[#071124] border border-slate-700 pl-9 pr-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="customer-note"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5"
                      >
                        Catatan Tambahan (Opsional)
                      </label>
                      <input
                        id="customer-note"
                        type="text"
                        maxLength={250}
                        value={customerNote}
                        onChange={(e) => setCustomerNote(e.target.value)}
                        placeholder="Contoh: Nomor WhatsApp untuk konfirmasi aktivasi"
                        className="w-full rounded-lg bg-[#071124] border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {errorMsg && (
                  <div className="rounded-lg bg-rose-950/60 border border-rose-700/60 px-3.5 py-2.5 text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1d6cff] hover:bg-[#1456d4] disabled:opacity-60 text-white font-semibold py-3 px-4 text-sm transition cursor-pointer"
                >
                  {submitting ? (
                   <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Memproses Klaim...
                    </>
                  ) : (
                    "Klaim Sekarang"
                  )}
                </button>
              </form>
            </div>
          ) : lookup?.status === "ALREADY_CLAIMED_AUTHORIZED" && lookup.claimDetails ? (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                {lookup.claimDetails.status === "PENDING_ACTIVATION" ? (
                  <Clock className="w-9 h-9 text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-9 h-9 text-emerald-400 shrink-0" />
                )}
                <div>
                  <span
                    className={`inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                      lookup.claimDetails.status === "PENDING_ACTIVATION"
                        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                        : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    Status: {lookup.claimDetails.status}
                  </span>
                  <h2 className="mt-1.5 text-xl font-bold text-white">
                    {lookup.claimDetails.status === "PENDING_ACTIVATION"
                      ? "Klaim Diterima — Menunggu Aktivasi Admin"
                      : "Klaim Hak Akses Berhasil"}
                  </h2>
                  <p className="mt-1 text-xs text-slate-300">
                    {lookup.claimDetails.status === "PENDING_ACTIVATION"
                      ? "Hak akses Anda telah dicatat. Aktivasi resmi memerlukan tindakan administrator HOME DIGITAL dan belum berstatus aktif hingga admin menyelesaikan undangan/aktivasi resmi."
                      : "Hak akses digital Anda telah berhasil diklaim. Simpan referensi klaim berikut."}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#071124] border border-slate-800 p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-400">Referensi Klaim</span>
                  <span className="font-mono font-bold text-white">
                    {lookup.claimDetails.claimReference}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Produk</span>
                  <span className="font-semibold text-white">{lookup.product?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Waktu Klaim</span>
                  <span className="text-slate-200">{formatWib(lookup.claimDetails.claimedAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Batas Garansi</span>
                  <span className="text-slate-200">
                    {formatWib(lookup.claimDetails.warrantyExpiresAt)}
                  </span>
                </div>
              </div>

              {lookup.claimDetails.activationProof && (
                <div className="rounded-xl bg-emerald-950/30 border border-emerald-800/50 p-4 text-xs">
                  <div className="font-semibold text-emerald-300 mb-1">Bukti Aktivasi Resmi:</div>
                  <div className="text-slate-200 break-all">{lookup.claimDetails.activationProof}</div>
                </div>
              )}

              {lookup.claimDetails.fulfillmentItems.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-blue-300">
                    Detail Hak Akses Resmi Anda
                  </div>
                  <button type="button" className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-white"
                    onClick={() => copyText("all", lookup.claimDetails!.fulfillmentItems.map((item) =>
                      item.structured ? stockFields(item.structured).map((field) => field.label + ": " + field.value).join("\n") : item.payload
                    ).join("\n\n"))}>
                    {copiedKey === "all" ? "Disalin" : "Salin Semua Data"}
                  </button>
                  {lookup.claimDetails.fulfillmentItems.map((item) => (
                    <div
                      key={item.slotCode}
                      className="rounded-xl bg-[#071124] border border-blue-900/50 p-3.5 space-y-2.5"
                    >
                      <div className="text-[11px] text-slate-400 font-mono">
                        Slot ID: {item.slotCode}
                      </div>

                      {item.structured ? (
                        <div className="space-y-2">
                          {stockFields(item.structured).map((field) => {
                            const copyId = `${item.slotCode}-${field.key}`;
                            const href = field.key === "support" ? getSupportHref(field.value) : undefined;
                            return (
                              <div
                                key={copyId}
                                className="rounded-lg bg-[#0d1a33] border border-slate-800 px-3 py-2 flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="text-[11px] text-slate-400">{field.label}</div>
                                  <div className="mt-0.5 text-xs sm:text-sm font-mono text-white break-all">
                                    {field.value}
                                    {href?.startsWith("https://") && (
                                      <a href={href} target="_blank" rel="noopener noreferrer" className="ml-2 text-blue-300 underline">
                                        Buka Panduan
                                      </a>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => copyText(copyId, field.value)}
                                  className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
                                >
                                  {copiedKey === copyId ? (
                                   <>
                                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                                      Disalin
                                    </>
                                  ) : (
                                   <>
                                      <Copy className="w-3.5 h-3.5" />
                                      Salin
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="text-sm font-mono text-white break-all">
                            {item.payload}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(item.slotCode, item.payload)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                          >
                            {copiedKey === item.slotCode ? (
                             <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                Disalin
                              </>
                            ) : (
                             <>
                                <Copy className="w-3.5 h-3.5" />
                                Salin
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {lookup.product?.activationInstructions && (
                <div className="rounded-xl bg-blue-950/30 border border-blue-900/50 p-4 text-xs text-slate-300 whitespace-pre-line">
                  <div className="font-semibold text-blue-300 mb-1.5">Langkah Penggunaan:</div>
                  {lookup.product.activationInstructions}
                </div>
              )}

              <p className="text-[11px] text-slate-400 text-center">
                Anda dapat me-refresh halaman ini dengan aman pada browser ini — sistem tidak akan
                mengambil stok baru.
              </p>
            </div>
          ) : null}
        </div>
      </main>

      <footer className="border-t border-slate-800/80 py-4 px-4 text-center text-xs text-slate-400">
        HOME DIGITAL — Independent Authorized Fulfillment Portal. Bukan situs resmi OpenAI.
      </footer>
    </div>
  );
}
