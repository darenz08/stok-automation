export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const state = globalThis as typeof globalThis & { hdExpiryTimer?: NodeJS.Timeout };
  if (state.hdExpiryTimer) return;
  const { sweepExpiredTokensAndReservations } = await import("@home-digital/core");
  let busy = false;
  async function sweep() {
    if (busy) return;
    busy = true;
    try {
      await sweepExpiredTokensAndReservations();
    } catch {
      console.error("Pelepasan reservasi gagal. Server akan mencoba kembali dalam satu menit.");
    } finally {
      busy = false;
    }
  }
  state.hdExpiryTimer = setInterval(sweep, 60_000);
  state.hdExpiryTimer.unref();
  void sweep();
}
