"use client";

import BrandHeader from "@/components/BrandHeader";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Loader2, KeyRound } from "lucide-react";

export default function AdminLoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [requiresTotp, setRequiresTotp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          ...(requiresTotp ? { totpCode: totpCode.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Login gagal.");
        return;
      }
      if (data.requiresTotp) {
        setRequiresTotp(true);
        return;
      }
      router.push("/admin");
      router.refresh();
    } catch {
      setError("Tidak dapat menghubungi server autentikasi.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#060d1b] text-slate-100 flex items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0d182d] border border-slate-800 p-8 shadow-2xl">
        <div className="mb-6"><BrandHeader subtitle="Masuk Admin" /></div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-identifier" className="block text-xs font-semibold text-slate-300 mb-1.5">
              Email atau Username
            </label>
            <input
              id="admin-identifier"
              type="text"
              required
              maxLength={160}
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="w-full rounded-lg bg-[#060d1b] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none"
              placeholder="Masukkan email atau username"
            />
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-300 mb-1.5">
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg bg-[#060d1b] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none"
              placeholder="••••••••••••"
            />
          </div>

          {requiresTotp && (
            <div>
              <label htmlFor="admin-totp" className="block text-xs font-semibold text-blue-300 mb-1.5">
                <span className="inline-flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5" />
                  Kode 2FA Authenticator (6 Digit)
                </span>
              </label>
              <input
                id="admin-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="w-full rounded-lg bg-[#060d1b] border border-blue-600 px-3.5 py-2.5 text-sm font-mono tracking-widest text-white focus:outline-none"
                placeholder="123456"
              />
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-rose-950/60 border border-rose-700/60 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1d6cff] hover:bg-[#1456d4] disabled:opacity-60 text-white font-semibold py-2.5 px-4 text-sm transition cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Memverifikasi...
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                Masuk Dashboard
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
