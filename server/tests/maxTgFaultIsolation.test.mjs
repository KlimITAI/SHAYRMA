import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { WebSocket } from 'ws';
import { createServerApp } from '../src/app.mjs';
import { parseAdminIds } from '../src/config/env.mjs';
import { createDatabase } from '../src/db/database.mjs';
import { createNotificationService } from '../src/services/notifications.mjs';

function buildSignedInitData(botToken, userObj) {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify(userObj));
  const sorted = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(sorted).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

async function apiJson(baseUrl, route, { method = 'GET', token = '', body, headers = {} } = {}) {
  const started = Date.now();
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const elapsedMs = Date.now() - started;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, elapsedMs, headers: res.headers };
}

async function startFaultServer({
  adminIds = 'telegram:100,max:777',
  hangMax = false,
  maxHttp500 = false,
  hangTelegram = false,
  tgHttp500 = false,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-fault-'));
  const tgCalls = [];
  const maxCalls = [];

  const fetchFn = async (url, init = {}) => {
    const urlStr = String(url);
    const signal = init.signal;

    const hangUntilAborted = () =>
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Simulated 10s upstream hang')), 10_000);
        if (signal) {
          if (signal.aborted) {
            clearTimeout(timer);
            const abortErr = new Error('The operation was aborted due to timeout');
            abortErr.name = 'TimeoutError';
            return reject(abortErr);
          }
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              const abortErr = new Error('The operation was aborted due to timeout');
              abortErr.name = 'TimeoutError';
              reject(abortErr);
            },
            { once: true },
          );
        }
      });

    if (urlStr.includes('platform-api.max.ru')) {
      maxCalls.push({ url: urlStr, body: init.body });
      if (hangMax) {
        await hangUntilAborted();
      }
      if (maxHttp500) {
        return {
          ok: false,
          status: 500,
          headers: new Headers(),
          async text() {
            return JSON.stringify({ error: 'MAX Upstream 500' });
          },
          async json() {
            return { error: 'MAX Upstream 500' };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async text() {
          return JSON.stringify({ message: { body: { mid: `max-${maxCalls.length}` } } });
        },
        async json() {
          return { message: { body: { mid: `max-${maxCalls.length}` } } };
        },
      };
    }

    if (urlStr.includes('api.telegram.org')) {
      tgCalls.push({ url: urlStr, body: init.body });
      if (hangTelegram) {
        await hangUntilAborted();
      }
      if (tgHttp500) {
        return {
          ok: false,
          status: 500,
          headers: new Headers(),
          async text() {
            return JSON.stringify({ ok: false, error_code: 500, description: 'TG Upstream 500' });
          },
          async json() {
            return { ok: false, error_code: 500, description: 'TG Upstream 500' };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        async text() {
          return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } });
        },
        async json() {
          return { ok: true, result: { message_id: tgCalls.length } };
        },
      };
    }

    throw new Error(`Unexpected upstream URL: ${urlStr}`);
  };

  const config = {
    port: 0,
    dataDir: dir,
    databaseUrl: `file:${path.join(dir, 'fault.db')}`,
    sessionSecret: 'fault-test-session-secret',
    adminPasscode: 'pass-fault-2026',
    adminIds: parseAdminIds(adminIds),
    telegramBotToken: 'tg-fault-token',
    maxBotToken: 'max-fault-token',
    maxApiBase: 'https://platform-api.max.ru',
    miniAppUrl: 'https://klimitai.github.io/SHAYRMA/',
    publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
    allowedOrigins: [],
    botWebhookSecret: 'hook-fault-secret',
    telegramWebhookSecret: 'tg-fault-secret',
    maxWebhookSecret: 'max-fault-secret',
    botMode: 'none',
    devMode: false,
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };

  const server = http.createServer();
  const runtime = await createServerApp({
    server,
    config,
    fetchFn,
    nowFn: () => new Date('2026-12-17T06:00:00Z'), // 13:00 local open hours
    serveStatic: false,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    config,
    runtime,
    tgCalls,
    maxCalls,
    async close() {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('MAX + Telegram Fault Isolation, CORS, Collision Guard & Queue Independence', () => {
  it('enforces real CORS OPTIONS preflight and cross-origin POST /api/orders from web.max.ru + rejects invalid auth with 401', async () => {
    const srv = await startFaultServer();
    try {
      // 1. CORS OPTIONS preflight from MAX Web origin
      const preflight = await fetch(`${srv.baseUrl}/api/orders`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://web.max.ru',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://web.max.ru');
      assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
      assert.match(preflight.headers.get('access-control-allow-headers') || '', /authorization/i);
      assert.match(preflight.headers.get('access-control-allow-methods') || '', /POST/i);

      // 2. Reject invalid / empty MAX initData with 401
      const emptyMaxAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        headers: { Origin: 'https://web.max.ru' },
        body: { platform: 'max', initData: '' },
      });
      assert.equal(emptyMaxAuth.status, 401);
      assert.match(emptyMaxAuth.data.error, /MAX/i);

      // 3. Reject unauthenticated POST /api/orders with 401
      const unauthOrder = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        headers: { Origin: 'https://web.max.ru' },
        body: {
          fulfillment: 'pickup',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(unauthOrder.status, 401);

      // 4. Valid MAX initData + cross-origin POST /api/orders -> 201
      const maxAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        headers: { Origin: 'https://klimitai.github.io' },
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 5001, name: 'Мария MAX' }),
        },
      });
      assert.equal(maxAuth.status, 200);
      assert.equal(maxAuth.headers.get('access-control-allow-origin'), 'https://klimitai.github.io');

      const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxAuth.data.token,
        headers: { Origin: 'https://web.max.ru' },
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: 'Без лука пожалуйста',
          idempotencyKey: 'max-cors-order-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(orderRes.status, 201);
      assert.equal(orderRes.data.order.source, 'max');
      assert.equal(orderRes.headers.get('access-control-allow-origin'), 'https://web.max.ru');
    } finally {
      await srv.close();
    }
  });

  it('keeps checkout and ALL kitchen actions < 500ms when MAX API hangs 10s or returns 500', async () => {
    const srv = await startFaultServer({ hangMax: true });
    try {
      const adminAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const maxClientAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 9001, first_name: 'Покупатель MAX' }),
        },
      });

      const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxClientAuth.data.token,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'card',
          requestedWaitMinutes: 15,
          idempotencyKey: 'fault-max-hang-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(orderRes.status, 201);
      assert.ok(orderRes.elapsedMs < 500, `POST /api/orders took ${orderRes.elapsedMs}ms (>= 500ms)`);
      const orderId = orderRes.data.order.id;

      for (const actionPath of ['accept', 'delay', 'ready', 'issue']) {
        const res = await apiJson(srv.baseUrl, `/api/kitchen/orders/${orderId}/${actionPath}`, {
          method: 'POST',
          token: adminAuth.data.token,
          body: {},
        });
        assert.equal(res.status, 200);
        assert.ok(res.elapsedMs < 500, `${actionPath} took ${res.elapsedMs}ms (>= 500ms) while MAX hangs`);
      }
    } finally {
      await srv.close();
    }
  });

  it('keeps checkout and ALL kitchen actions < 500ms when Telegram API hangs 10s or returns 500', async () => {
    const srv = await startFaultServer({ hangTelegram: true, tgHttp500: true });
    try {
      const adminAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 777, first_name: 'MAX Админ' }),
        },
      });
      assert.equal(adminAuth.data.user.role, 'admin');

      const tgClientAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 9002, first_name: 'Покупатель TG' }),
        },
      });

      const orderRes = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgClientAuth.data.token,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          idempotencyKey: 'fault-tg-hang-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(orderRes.status, 201);
      assert.ok(orderRes.elapsedMs < 500, `POST /api/orders took ${orderRes.elapsedMs}ms (>= 500ms)`);
      const orderId = orderRes.data.order.id;

      for (const actionPath of ['accept', 'delay', 'ready', 'cancel']) {
        const body = actionPath === 'cancel' ? { stockAction: 'return', cancelReason: 'Тест' } : {};
        const res = await apiJson(srv.baseUrl, `/api/kitchen/orders/${orderId}/${actionPath}`, {
          method: 'POST',
          token: adminAuth.data.token,
          body,
        });
        assert.equal(res.status, 200);
        assert.ok(res.elapsedMs < 500, `${actionPath} took ${res.elapsedMs}ms (>= 500ms) while TG hangs`);
      }
    } finally {
      await srv.close();
    }
  });

  it('isolates Telegram and MAX notification queues so a blocked/hanging platform never starves the other', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-qiso-'));
    const db = await createDatabase({
      databaseUrl: `file:${path.join(dir, 'q.db')}`,
      adminIds: parseAdminIds('telegram:101,max:202'),
      shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
    });

    try {
      let maxInFlight = 0;
      const tgDeliveries = [];

      const isolatedFetch = async (url, init = {}) => {
        const urlStr = String(url);
        if (urlStr.includes('platform-api.max.ru')) {
          maxInFlight += 1;
          // Hang until aborted by requestTimeoutMs
          await new Promise((_resolve, reject) => {
            init.signal?.addEventListener(
              'abort',
              () => {
                const err = new Error('Timeout');
                err.name = 'TimeoutError';
                reject(err);
              },
              { once: true },
            );
          });
        }
        if (urlStr.includes('api.telegram.org')) {
          const parsed = JSON.parse(init.body || '{}');
          tgDeliveries.push({ chatId: parsed.chat_id, text: parsed.text });
          return {
            ok: true,
            status: 200,
            async json() {
              return { ok: true, result: { message_id: tgDeliveries.length } };
            },
            async text() {
              return '{}';
            },
          };
        }
        throw new Error(`Unexpected URL ${urlStr}`);
      };

      const notif = createNotificationService({
        db,
        config: {
          telegramBotToken: 'tg-tok',
          maxBotToken: 'max-tok',
          maxApiBase: 'https://platform-api.max.ru',
        },
        fetchFn: isolatedFetch,
        requestTimeoutMs: 2500,
      });

      // Saturate MAX queue with 10 hanging MAX customer notifications (exceeds old concurrency=4!)
      const maxPromises = Array.from({ length: 10 }, (_, idx) =>
        notif.notifyCustomerStatus(
          { id: idx + 1, orderNumber: 300 + idx, source: 'max', platform: 'max', platformUserId: String(800 + idx) },
          'ready',
        ),
      );
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(maxInFlight >= 4, 'MAX queue should be actively saturated by hanging MAX calls');

      // While MAX workers are 100% clogged, Telegram customer notification must deliver in < 150ms!
      const tgStart = Date.now();
      await notif.notifyCustomerStatus(
        { id: 99, orderNumber: 499, source: 'telegram', platform: 'telegram', platformUserId: '555' },
        'ready',
      );
      const tgMs = Date.now() - tgStart;
      assert.ok(tgMs < 150, `Telegram notification took ${tgMs}ms despite saturated MAX queue`);
      assert.equal(tgDeliveries.length, 1);
      assert.equal(tgDeliveries[0].chatId, '555');

      await notif.drain(100);
      void maxPromises;
    } finally {
      await db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prevents TG ID=100 vs MAX ID=100 collisions and supports direct MAX admin + /link admin sync cleanly', async () => {
    const srv = await startFaultServer({ adminIds: 'telegram:100,max:777' });
    try {
      // Same numeric ID 100 in Telegram (admin) vs MAX (guest): must stay completely isolated!
      const tg100 = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'TG Админ' }),
        },
      });
      const max100 = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 100, first_name: 'MAX Гость' }),
        },
      });
      assert.equal(tg100.data.user.role, 'admin');
      assert.equal(max100.data.user.role, 'guest');
      assert.notEqual(tg100.data.user.id, max100.data.user.id);

      // Direct MAX admin in ADMIN_IDS
      const max777 = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 777, first_name: 'MAX Шеф' }),
        },
      });
      assert.equal(max777.data.user.role, 'admin');

      // /link code created by TG admin -> redeemed in MAX -> MAX /auth/session gets role 'admin'
      const linkRes = await apiJson(srv.baseUrl, '/api/admin/staff/link-code', {
        method: 'POST',
        token: tg100.data.token,
        body: { role: 'admin', targetName: 'Макс Админ Второй' },
      });
      assert.equal(linkRes.status, 200);
      const code = linkRes.data.code;

      const redeemHook = await apiJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, {
        method: 'POST',
        body: {
          update_type: 'message_created',
          message: {
            sender: { user_id: 5566, name: 'Второй Телефон', username: 'max_admin_2', is_bot: false },
            recipient: { chat_id: 5566 },
            body: { mid: 'mid-link-max-1', text: `/link ${code}` },
          },
        },
      });
      assert.equal(redeemHook.status, 200);
      await new Promise((r) => setTimeout(r, 80));

      const linkedMaxAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 5566, name: 'Второй Телефон' }),
        },
      });
      assert.equal(linkedMaxAuth.status, 200);
      assert.equal(linkedMaxAuth.data.user.role, 'admin');
      assert.equal(linkedMaxAuth.data.user.platform, 'max');

      // Connect WS for max:100 and tg:100 and verify max:100 order only notifies max:100, never tg:100 personal /orders/my
      const maxWs = new WebSocket(`${srv.baseUrl.replace('http', 'ws')}/ws?token=${encodeURIComponent(max100.data.token)}`);
      const maxEvents = [];
      maxWs.on('message', (raw) => maxEvents.push(JSON.parse(String(raw))));
      await new Promise((r) => maxWs.once('open', r));

      const maxOrder = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: max100.data.token,
        body: {
          fulfillment: 'pickup',
          requestedWaitMinutes: 15,
          idempotencyKey: 'max-100-only-order',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(maxOrder.status, 201);

      const tgMyOrders = await apiJson(srv.baseUrl, '/api/orders/my', { token: tg100.data.token });
      const maxMyOrders = await apiJson(srv.baseUrl, '/api/orders/my', { token: max100.data.token });
      assert.equal(tgMyOrders.data.orders.length, 0);
      assert.equal(maxMyOrders.data.orders.length, 1);
      assert.equal(maxMyOrders.data.orders[0].platform, 'max');

      // Verify syncing user session for max:5566 never overwrites tg:100's identity/role!
      const tgWs = new WebSocket(`${srv.baseUrl.replace('http', 'ws')}/ws?token=${encodeURIComponent(tg100.data.token)}`);
      const tgEvents = [];
      tgWs.on('message', (raw) => tgEvents.push(JSON.parse(String(raw))));
      await new Promise((r) => tgWs.once('open', r));
      await new Promise((r) => setTimeout(r, 40));

      srv.runtime.hub.syncUserSession(linkedMaxAuth.data.user);
      await new Promise((r) => setTimeout(r, 80));
      const leakedUpdate = tgEvents.find((e) => e.event === 'user:updated' && e.payload?.user?.platform === 'max');
      assert.equal(leakedUpdate, undefined, 'syncUserSession must NEVER push another platform user object to tg:100');

      maxWs.close();
      tgWs.close();
    } finally {
      await srv.close();
    }
  });
});
