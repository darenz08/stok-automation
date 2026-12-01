"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, KeyRound, ArrowRight, CheckCircle2, Loader2, AlertCircle } from "lucide-react";

function extractClaimToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  // If customer pasted a full claim URL like http://.../claim/hd_clm_xxx, extract the token segment
  const urlMatch = trimmed.match(/\/claim\/([A-Za-z0-9_-]+)/i);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  return trimmed;
}

export default function HomeLandingPage() {
  const router = useRouter();
  const [tokenInput, setTokenInput] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (checking) return;

    const extracted = extractClaimToken(tokenInput);
    if (!extracted) {
      setError("Masukkan token klaim (hd_clm_...) atau paste tautan klaim dari admin HOME DIGITAL.");
      return;
    }

    if (/^(TG-VERIFIED-|PAY-|WARRANTY-)/i.test(extracted)) {
      setError(
        "Yang Anda masukkan adalah Referensi Pembayaran, bukan Token Klaim. Masukkan token yang diawali hd_clm_... atau paste langsung tautan klaim dari admin."
      );
      return;
    }

    if (extracted.length < 16) {
      setError("Format token klaim tidak valid. Token klaim resmi diawali dengan hd_clm_...");
      return;
    }

    setChecking(true);
    setError("");
    try {
      // Read-only pre-check (never mutates stock/reservation) so errors are shown immediately
      const res = await fetch("/api/claim/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: extracted }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setError(
          data?.error?.message ||
            "Server sedang mengalami gangguan saat memeriksa token. Silakan coba lagi beberapa saat."
        );
        setChecking(false);
        return;
      }

      if (data.status === "INVALID") {
        setError(
          "Token klaim tidak ditemukan. Pastikan Anda menyalin seluruh token (hd_clm_...) atau tautan klaim dengan benar."
        );
        setChecking(false);
        return;
      }

      router.push(`/claim/${encodeURIComponent(extracted)}`);
    } catch {
      setError("Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.");
      setChecking(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#071124] text-slate-100 flex flex-col justify-between">
      <header className="border-b border-slate-800/80 bg-[#09152b]/90 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-[#1d6cff] flex items-center justify-center font-bold text-white shadow-lg shadow-blue-600/25">
              HD
            </div>
            <div>
              <div className="text-sm font-bold tracking-wide text-white">HOME DIGITAL</div>
              <div className="text-xs text-slate-400">ChatGPT Claim Center</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-300 bg-blue-500/10 border border-blue-500/25 px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" />
            Secure Entitlement Portal
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg">
          <div className="rounded-2xl bg-[#0d1a33] border border-slate-800 p-6 sm:p-8 shadow-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-400 mb-3">
              <KeyRound className="w-4 h-4" />
              Pengambilan Hak Akses Terverifikasi
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Klaim Akses ChatGPT Anda
            </h1>
            <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
              Masukkan token klaim rahasia (<code>hd_clm_...</code>) atau paste langsung tautan klaim
              yang telah dikirimkan oleh administrator HOME DIGITAL setelah verifikasi pembayaran Anda.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="claim-token-input"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5"
                >
                  Token Klaim atau Tautan Klaim
                </label>
                <input
                  id="claim-token-input"
                  type="text"
                  value={tokenInput}
                  disabled={checking}
                  onChange={(e) => {
                    setTokenInput(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder="hd_clm_... atau https://.../claim/hd_clm_..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg bg-[#071124] border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"
                />
                {error && (
                  <div
                    role="alert"
                    className="mt-2 flex items-start gap-2 rounded-lg bg-rose-950/60 border border-rose-700/60 px-3 py-2 text-xs text-rose-200"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={checking}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1d6cff] hover:bg-[#1456d4] disabled:opacity-60 text-white font-semibold py-2.5 px-4 text-sm transition cursor-pointer"
              >
                {checking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Memeriksa Token Klaim...
                  </>
                ) : (
                  <>
                    Lanjutkan ke Halaman Klaim
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-800 space-y-2 text-xs text-slate-400">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Tidak memerlukan registrasi akun di portal ini.</span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Hanya menggunakan mekanisme aktivasi resmi. Tidak membagikan kredensial bersama,
                  password, atau cookie sesi.
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-slate-800/80 py-5 px-4 text-center text-xs text-slate-400">
        <p className="max-w-2xl mx-auto">
          HOME DIGITAL adalah portal pengelolaan dan pemenuhan hak akses digital independen. Layanan
          ini bukan merupakan situs resmi OpenAI dan tidak berafiliasi langsung dengan OpenAI.
        </p>
      </footer>
    </div>
  );
}
