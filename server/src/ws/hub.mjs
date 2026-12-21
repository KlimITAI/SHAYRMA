import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { verifySessionToken } from '../auth/session.mjs';
import { extractCookieToken } from '../middleware/auth.mjs';

/**
 * Real-time WebSocket hub with per-user and staff-only room isolation plus proxy keepalive ping/pong.
 */
export function createWsHub({ server, db, config, heartbeatMs = 25000 }) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set();

  function safeSend(ws, event, payload) {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify({ event, payload, ts: Date.now() }));
  }

  wss.on('connection', async (ws, req) => {
    try {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const token = url.searchParams.get('token') || extractCookieToken(req);
      let authUser = null;

      if (token) {
        try {
          const parsed = verifySessionToken(token, config.sessionSecret);
          if (parsed.tokenId && typeof db.getActiveAuthSession === 'function') {
            const active = await db.getActiveAuthSession(parsed.tokenId);
            authUser = active?.user || null;
          } else {
            authUser = await db.getUserById(parsed.userId);
          }
        } catch {
          authUser = null;
        }
      }

      const clientMeta = { ws, user: authUser, isAlive: true };
      clients.add(clientMeta);

      ws.on('pong', () => {
        clientMeta.isAlive = true;
      });

      ws.on('close', () => {
        clients.delete(clientMeta);
      });

      ws.on('error', () => {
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

  const heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      if (client.ws.readyState !== 1) {
        clients.delete(client);
        continue;
      }
      if (client.isAlive === false) {
        clients.delete(client);
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        clients.delete(client);
      }
    }
  }, heartbeatMs);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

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
      const normPlatform = String(platform || '').toLowerCase();
      const targetId = String(platformUserId || '').trim();
      if (!targetId) return;

      for (const client of clients) {
        const u = client.user;
        if (!u) continue;
        const directMatch = u.platform === normPlatform && String(u.platformUserId) === targetId;
        const linkedMatch =
          (normPlatform === 'telegram' && u.linkedTelegramId && String(u.linkedTelegramId) === targetId) ||
          (normPlatform === 'max' && u.linkedMaxId && String(u.linkedMaxId) === targetId);
        if (directMatch || linkedMatch) {
          safeSend(client.ws, event, payload);
        }
      }
    },

    syncUserSession(updatedUser) {
      if (!updatedUser) return;
      const targetPlatform = String(updatedUser.platform || '').toLowerCase();
      const targetPlatformUserId = String(updatedUser.platformUserId || '').trim();
      for (const client of clients) {
        const u = client.user;
        if (!u) continue;
        const sameId = updatedUser.id && u.id === updatedUser.id;
        const directMatch =
          targetPlatform &&
          targetPlatformUserId &&
          u.platform === targetPlatform &&
          String(u.platformUserId) === targetPlatformUserId;
        if (sameId || directMatch) {
          client.user = { ...u, ...updatedUser };
          safeSend(client.ws, 'user:updated', { user: client.user });
          continue;
        }

        const linkedMatch =
          (targetPlatform === 'telegram' && u.linkedTelegramId && String(u.linkedTelegramId) === targetPlatformUserId) ||
          (targetPlatform === 'max' && u.linkedMaxId && String(u.linkedMaxId) === targetPlatformUserId);
        if (linkedMatch && u.id && db?.getUserById) {
          void db
            .getUserById(u.id)
            .then((freshSelf) => {
              if (!freshSelf) return;
              client.user = { ...u, ...freshSelf };
              safeSend(client.ws, 'user:updated', { user: client.user });
            })
            .catch(() => {});
        }
      }
    },

    getStats() {
      let kdsClients = 0;
      for (const client of clients) {
        if (client.ws.readyState !== 1) continue;
        const role = client.user?.role;
        if (role === 'cook' || role === 'admin') {
          kdsClients += 1;
        }
      }
      return {
        totalClients: clients.size,
        kdsClients,
      };
    },

    close() {
      clearInterval(heartbeatTimer);
      for (const client of clients) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          // Ignore close errors
        }
      }
      clients.clear();
      wss.close();
    },
  };
}
