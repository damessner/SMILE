import { useEffect, useState } from 'react';

export const LIVE_CLOCK_INTERVAL_MS = 15_000;

/**
 * Returns a ticking `Date.now()` timestamp while `enabled` is true.
 * Updates every `intervalMs` (default 15s) and immediately when the page
 * returns to the foreground (`document.visibilityState === 'visible'`).
 */
export function useLiveClock(enabled: boolean, intervalMs = LIVE_CLOCK_INTERVAL_MS): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!enabled) return;

    const tick = () => setNowMs(Date.now());
    tick();

    const timerId = window.setInterval(tick, intervalMs);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, intervalMs]);

  return nowMs;
}
