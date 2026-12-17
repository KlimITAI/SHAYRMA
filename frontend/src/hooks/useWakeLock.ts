import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

/**
 * Manages Screen Wake Lock cleanly on supported mobile browsers, re-acquiring on tab return.
 */
export function useWakeLock(defaultEnabled = false) {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [enabled, setEnabled] = useState(defaultEnabled && supported);
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const requestLock = useCallback(async () => {
    if (!supported) return false;
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock?.request('screen');
      if (!sentinel) return false;
      sentinelRef.current = sentinel;
      setActive(true);
      sentinel.addEventListener?.('release', () => {
        if (sentinelRef.current === sentinel) {
          setActive(false);
        }
      });
      return true;
    } catch {
      setActive(false);
      return false;
    }
  }, [supported]);

  const releaseLock = useCallback(async () => {
    const cur = sentinelRef.current;
    sentinelRef.current = null;
    setActive(false);
    if (cur && !cur.released) {
      await cur.release().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      void releaseLock();
      return;
    }
    void requestLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && enabled) {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      void releaseLock();
    };
  }, [enabled, releaseLock, requestLock]);

  return {
    supported,
    enabled,
    active,
    toggle: () => setEnabled((prev) => !prev),
    setEnabled,
  };
}
