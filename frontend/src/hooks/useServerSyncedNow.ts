import { useEffect, useRef, useState } from 'react';

/**
 * Computes current server-aligned epoch milliseconds from settings.serverNow so
 * timed UI countdowns stay accurate even when device wall clocks drift from server time.
 */
export function useServerSyncedNow(
  serverNowIso: string | undefined,
  tickEnabled: boolean,
  intervalMs = 1000,
): number {
  const [clientNowMs, setClientNowMs] = useState(() => Date.now());
  const syncRef = useRef<{ serverMs: number | null; capturedAtClientMs: number }>({
    serverMs: null,
    capturedAtClientMs: Date.now(),
  });
  const lastIsoRef = useRef<string | undefined>(undefined);

  if (serverNowIso !== lastIsoRef.current) {
    lastIsoRef.current = serverNowIso;
    const parsed = serverNowIso ? Date.parse(serverNowIso) : NaN;
    const now = Date.now();
    syncRef.current = {
      serverMs: Number.isFinite(parsed) ? parsed : null,
      capturedAtClientMs: now,
    };
  }

  useEffect(() => {
    setClientNowMs(Date.now());
  }, [serverNowIso]);

  useEffect(() => {
    if (!tickEnabled) return;
    const id = window.setInterval(() => setClientNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, tickEnabled]);

  const { serverMs, capturedAtClientMs } = syncRef.current;
  if (serverMs === null) {
    return clientNowMs;
  }
  return serverMs + Math.max(0, clientNowMs - capturedAtClientMs);
}
