/**
 * Screen wake lock hook (SPEC §8): acquire while `active`, release on hidden,
 * reacquire on visible. No-op where unsupported (navigator.wakeLock absent).
 */
import { useEffect } from 'react';

function wakeLockApi(): WakeLock | null {
  if (typeof navigator === 'undefined') return null;
  // Feature-detect: not all mobile browsers ship the Screen Wake Lock API.
  if (!('wakeLock' in navigator)) return null;
  return navigator.wakeLock;
}

export function useWakeLock(active: boolean): void {
  useEffect(() => {
    const api = wakeLockApi();
    if (!active || api === null) return;

    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;
    // In-flight guard: sentinel stays null while request() is pending, so a
    // visibilitychange in that window would start a second overlapping
    // request whose resolution orphans (never releases) the other lock.
    let pending = false;

    const acquire = async (): Promise<void> => {
      if (pending) return;
      pending = true;
      try {
        const lock = await api.request('screen');
        if (disposed || (sentinel !== null && !sentinel.released)) {
          void lock.release();
          return;
        }
        sentinel = lock;
      } catch {
        // Denied (low battery, not visible, …) — degrade silently.
        sentinel = null;
      } finally {
        pending = false;
      }
    };

    const onVisibility = () => {
      // The UA auto-releases on hide; reacquire when we come back.
      if (document.visibilityState === 'visible' && (sentinel === null || sentinel.released)) {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel !== null && !sentinel.released) void sentinel.release();
      sentinel = null;
    };
  }, [active]);
}
