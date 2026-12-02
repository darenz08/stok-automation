import { sweepExpiredTokensAndReservations } from "@home-digital/core";

export function startReservationSweep() {
  const state = globalThis as typeof globalThis & { hdExpiryTimer?: NodeJS.Timeout };
  if (state.hdExpiryTimer) return;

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
