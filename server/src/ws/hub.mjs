import { WebSocketServer } from 'ws';
import { verifySessionToken } from '../auth/session.mjs';

/**
 * Real-time WebSocket hub with per-user and staff-only room isolation.
 */
export function createWsHub({ server, db, config }) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set();

  function safeSend(ws, event, payload) {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify({ event, payload, ts: Date.now() }));
  }

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const token = url.searchParams.get('token');
      let authUser = null;

      if (token) {
        try {
          const parsed = verifySessionToken(token, config.sessionSecret);
          authUser = await db.getUserById(parsed.userId);
        } catch {
          authUser = null;
        }
      }

      const clientMeta = { ws, user: authUser };
      clients.add(clientMeta);

      ws.on('close', () => {
        clients.delete(clientMeta);
      });

      safeSend(ws, 'ws:connected', {
        role: authUser?.role || 'guest',
        platform: authUser?.platform || 'web',
      });
    } catch {
      ws.close();
    }
  });

  return {
    broadcastAll(event, payload) {
      for (const client of clients) {
        safeSend(client.ws, event, payload);
      }
    },

    broadcastToStaff(event, payload) {
      for (const client of clients) {
        const role = client.user?.role;
        if (role === 'cook' || role === 'admin') {
          safeSend(client.ws, event, payload);
        }
      }
    },

    sendToUser(platform, platformUserId, event, payload) {
      const targetKey = `${String(platform).toLowerCase()}:${String(platformUserId)}`;
      for (const client of clients) {
        if (!client.user) continue;
        const key = `${client.user.platform}:${client.user.platformUserId}`;
        if (key === targetKey) {
          safeSend(client.ws, event, payload);
        }
      }
    },

    close() {
      wss.close();
    },
  };
}
