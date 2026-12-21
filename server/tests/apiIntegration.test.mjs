import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createServerApp } from '../src/app.mjs';
import { parseAdminIds } from '../src/config/env.mjs';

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

async function startTestServer(adminIds = 'telegram:100') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-api-'));
  const config = {
    port: 0,
    dataDir: dir,
    databaseUrl: `file:${path.join(dir, 'api.db')}`,
    sessionSecret: 'test-session-secret',
    adminPasscode: 'pass-123',
    adminIds: parseAdminIds(adminIds),
    telegramBotToken: 'tg-secret-token',
    maxBotToken: 'max-secret-token',
    maxApiBase: 'https://platform-api.max.ru',
    miniAppUrl: 'https://klimitai.github.io/SHAYRMA/',
    publicUrl: '',
    botWebhookSecret: 'hook-secret',
    botMode: 'none',
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };
  const noopFetch = async () => ({
    ok: true,
    async json() { return { ok: true, result: { message_id: 1 } }; },
    async text() { return '{}'; },
  });

  const server = http.createServer();
  const runtime = await createServerApp({ server, config, fetchFn: noopFetch, nowFn: () => new Date('2026-12-16T07:00:00Z') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    config,
    async close() {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function apiJson(baseUrl, route, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('REST API permissions, guest isolation, kitchen, inventory, and admin endpoints', () => {
  it('enforces role guards (401 unauthenticated, 403 guest/cook escalation, 200 authorized)', async () => {
    const srv = await startTestServer('telegram:100');
    try {
      // Unauthenticated cannot access kitchen or admin
      assert.equal((await apiJson(srv.baseUrl, '/api/kitchen/orders')).status, 401);
      assert.equal((await apiJson(srv.baseUrl, '/api/admin/staff')).status, 401);

      // Tampered Telegram initData rejected
      const badAuth = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'telegram', initData: 'user=%7B%22id%22%3A100%7D&hash=deadbeef' },
      });
      assert.equal(badAuth.status, 401);

      // Admin signs in via valid TG initData
      const adminSession = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Владелец' }),
        },
      });
      assert.equal(adminSession.status, 200);
      assert.equal(adminSession.data.user.role, 'admin');
      const adminToken = adminSession.data.token;

      // Guest signs in via MAX initData -> role guest
      const guestSession = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 200, first_name: 'Гость' }),
        },
      });
      assert.equal(guestSession.status, 200);
      assert.equal(guestSession.data.user.role, 'guest');
      const guestToken = guestSession.data.token;

      // Guest blocked from kitchen, test-order, and admin endpoints
      assert.equal((await apiJson(srv.baseUrl, '/api/kitchen/orders', { token: guestToken })).status, 403);
      assert.equal((await apiJson(srv.baseUrl, '/api/admin/staff', { token: guestToken })).status, 403);
      assert.equal(
        (await apiJson(srv.baseUrl, '/api/admin/test-order', { method: 'POST', token: guestToken })).status,
        403,
      );

      // Admin promotes Telegram user 300 to cook
      const addCook = await apiJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: adminToken,
        body: { platform: 'telegram', platformUserId: '300', firstName: 'Повар Артём', role: 'cook' },
      });
      assert.equal(addCook.status, 200);

      const cookSession = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 300, first_name: 'Артём' }),
        },
      });
      assert.equal(cookSession.data.user.role, 'cook');
      const cookToken = cookSession.data.token;

      // Cook can access kitchen, CANNOT access admin staff/test-order
      assert.equal((await apiJson(srv.baseUrl, '/api/kitchen/orders', { token: cookToken })).status, 200);
      assert.equal((await apiJson(srv.baseUrl, '/api/admin/staff', { token: cookToken })).status, 403);
      assert.equal(
        (await apiJson(srv.baseUrl, '/api/admin/test-order', { method: 'POST', token: cookToken })).status,
        403,
      );

      // Unauthenticated browser cannot forge anonymous web session or place orders
      const webRejected = await apiJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'web', webUserId: 'browser-abc', firstName: 'Клиент Сайта' },
      });
      assert.equal(webRejected.status, 401);

      const unauthOrder = await apiJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        body: {
          fulfillment: 'pickup',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(unauthOrder.status, 401);

      // Admin creates fake online order -> kitchen ready -> evening report reflects sale & grams
      const fakeOrderRes = await apiJson(srv.baseUrl, '/api/admin/test-order', {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(fakeOrderRes.status, 201);
      const fakeOrder = fakeOrderRes.data.order;

      // Guest /api/orders/my does NOT contain admin's fake order!
      const guestMy = await apiJson(srv.baseUrl, '/api/orders/my', { token: guestToken });
      assert.equal(guestMy.data.orders.length, 0);

      // Cook completes the fake order -> evening report updates
      const readyRes = await apiJson(srv.baseUrl, `/api/kitchen/orders/${fakeOrder.id}/ready`, {
        method: 'POST',
        token: cookToken,
      });
      assert.equal(readyRes.status, 200);
      assert.equal(readyRes.data.order.status, 'ready');

      const reportRes = await apiJson(srv.baseUrl, '/api/admin/inventory/report', { token: adminToken });
      assert.equal(reportRes.status, 200);
      assert.equal(reportRes.data.revenue.onlineCount, 1);
      assert.ok(reportRes.data.revenue.onlineRevenueRub > 0);

      // Admin can create a new menu dish, set its recipe, and restock in kg
      const newDishRes = await apiJson(srv.baseUrl, '/api/admin/menu-items', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'Любо-Фирменная Новинка',
          weightGrams: 410,
          priceRub: 410,
          description: 'Тестовая позиция меню',
        },
      });
      assert.equal(newDishRes.status, 201);
      assert.equal(newDishRes.data.item.name, 'Любо-Фирменная Новинка');

      const recipeRes = await apiJson(srv.baseUrl, `/api/admin/recipes/menu/${newDishRes.data.item.id}`, {
        method: 'PUT',
        token: adminToken,
        body: { rows: [{ ingredientId: 'chicken', grams: 160 }] },
      });
      assert.equal(recipeRes.status, 200);

      const restockRes = await apiJson(srv.baseUrl, '/api/admin/inventory/restock', {
        method: 'POST',
        token: adminToken,
        body: { ingredientId: 'chicken', amount: 1.5, unit: 'kg', mode: 'add' },
      });
      assert.equal(restockRes.status, 200);
      assert.equal(restockRes.data.ingredient.addedTodayGrams, 1500);
    } finally {
      await srv.close();
    }
  });

  it('isolates WebSocket order broadcasts to staff and owner, and blocks online checkout at 20:40', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-ws-'));
    const config = {
      port: 0,
      dataDir: dir,
      databaseUrl: `file:${path.join(dir, 'ws.db')}`,
      sessionSecret: 'ws-secret',
      adminPasscode: 'pass-123',
      adminIds: parseAdminIds('telegram:100'),
      telegramBotToken: 'tg-secret-token',
      maxBotToken: 'max-secret-token',
      maxApiBase: 'https://platform-api.max.ru',
      miniAppUrl: 'https://klimitai.github.io/SHAYRMA/',
      publicUrl: '',
      botWebhookSecret: 'hook-secret',
      botMode: 'none',
      shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
    };
    const noopFetch = async () => ({ ok: true, async json() { return { ok: true }; }, async text() { return '{}'; } });
    const server = http.createServer();
    // 20:40 local Asia/Novokuznetsk (UTC+7) = 13:40 UTC
    const runtime = await createServerApp({ server, config, fetchFn: noopFetch, nowFn: () => new Date('2026-12-16T13:40:00Z') });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const wsUrl = `ws://127.0.0.1:${server.address().port}/ws`;

    try {
      const adminSession = await apiJson(baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(config.telegramBotToken, { id: 100, first_name: 'Админ' }),
        },
      });
      const guestSession = await apiJson(baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(config.telegramBotToken, { id: 200, first_name: 'Гость' }),
        },
      });

      const guestMsgs = [];
      const adminMsgs = [];
      const guestWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(guestSession.data.token)}`);
      const adminWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(adminSession.data.token)}`);
      guestWs.onmessage = (e) => guestMsgs.push(JSON.parse(String(e.data)));
      adminWs.onmessage = (e) => adminMsgs.push(JSON.parse(String(e.data)));

      await new Promise((r) => setTimeout(r, 150));

      // Guest online checkout at 20:40 must fail with 403 cutoff
      const blocked = await apiJson(baseUrl, '/api/orders', {
        method: 'POST',
        token: guestSession.data.token,
        body: {
          phone: '+79991234567',
          fulfillment: 'pickup',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(blocked.status, 403);

      // Admin fake online test order succeeds even after cutoff & reaches ONLY admin WS, NOT guest WS
      const testRes = await apiJson(baseUrl, '/api/admin/test-order', {
        method: 'POST',
        token: adminSession.data.token,
      });
      assert.equal(testRes.status, 201);
      await new Promise((r) => setTimeout(r, 150));

      assert.ok(adminMsgs.some((m) => m.event === 'order:created'));
      assert.ok(!guestMsgs.some((m) => m.event === 'order:created'));

      guestWs.close();
      adminWs.close();
    } finally {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('disables caching for HTML and /api/version while caching hashed /assets/* long-term', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-static-'));
    const distDir = path.join(dir, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>ok</body></html>', 'utf8');
    fs.writeFileSync(
      path.join(distDir, 'version.json'),
      JSON.stringify({ version: 'v.1.0.1799999', buildTimestamp: '1799999' }),
      'utf8',
    );
    fs.writeFileSync(path.join(distDir, 'assets', 'index.deadbeef.js'), 'console.log(1);', 'utf8');

    const config = {
      port: 0,
      dataDir: dir,
      databaseUrl: `file:${path.join(dir, 'static.db')}`,
      sessionSecret: 'test-session-secret',
      adminPasscode: 'pass-123',
      adminIds: parseAdminIds(''),
      telegramBotToken: '',
      maxBotToken: '',
      maxApiBase: 'https://platform-api.max.ru',
      miniAppUrl: 'http://127.0.0.1/',
      publicUrl: '',
      botWebhookSecret: 'hook-secret',
      botMode: 'none',
      shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
    };

    const server = http.createServer();
    const runtime = await createServerApp({
      server,
      config,
      serveStatic: true,
      frontendDistDir: distDir,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const rootRes = await fetch(`${baseUrl}/`);
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('cache-control') || '', /no-store/);
      assert.match(rootRes.headers.get('cache-control') || '', /no-cache/);
      assert.equal(rootRes.headers.get('pragma'), 'no-cache');
      assert.equal(rootRes.headers.get('expires'), '0');
      assert.equal(rootRes.headers.get('etag'), null);

      const verRes = await fetch(`${baseUrl}/api/version`);
      assert.equal(verRes.status, 200);
      assert.match(verRes.headers.get('cache-control') || '', /no-store/);
      const verJson = await verRes.json();
      assert.equal(verJson.version, 'v.1.0.1799999');
      assert.equal(verJson.buildTimestamp, '1799999');

      const assetRes = await fetch(`${baseUrl}/assets/index.deadbeef.js`);
      assert.equal(assetRes.status, 200);
      assert.equal(assetRes.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    } finally {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
