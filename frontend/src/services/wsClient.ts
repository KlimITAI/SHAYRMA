import { resolveApiBaseUrl } from './apiClient';

export interface WsMessage {
  event: string;
  payload: unknown;
  ts: number;
}

export function buildWsUrl(token: string): string {
  const apiBase = resolveApiBaseUrl();
  if (apiBase.startsWith('http://') || apiBase.startsWith('https://')) {
    const wsBase = apiBase.replace(/^http/i, 'ws');
    return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export function connectRealtimeWs(
  token: string,
  onEvent: (msg: WsMessage) => void,
  onConnectionChange?: (connected: boolean) => void,
): () => void {
  if (typeof window === 'undefined' || !token) {
    return () => {};
  }

  let closedByCaller = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closedByCaller) return;
    try {
      socket = new WebSocket(buildWsUrl(token));
      socket.onopen = () => onConnectionChange?.(true);
      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsMessage;
          onEvent(parsed);
        } catch {
          // Ignore malformed frame
        }
      };
      socket.onclose = () => {
        onConnectionChange?.(false);
        if (!closedByCaller) {
          retryTimer = window.setTimeout(connect, 2500);
        }
      };
      socket.onerror = () => {
        socket?.close();
      };
    } catch {
      onConnectionChange?.(false);
      retryTimer = window.setTimeout(connect, 3000);
    }
  };

  connect();

  return () => {
    closedByCaller = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    socket?.close();
  };
}
