import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServerApp } from '../src/app.mjs';
import { parseAdminIds } from '../src/config/env.mjs';
import { openSqlAdapter } from '../src/db/dialect.mjs';
import { createBotUpdateHandler } from '../src/routes/webhookRoutes.mjs';
import { startBotWorkers } from '../src/services/botRunner.mjs';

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

async function reqJson(baseUrl, route, { method = 'GET', token = '', body, rawBody, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined || rawBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers };
}

async function startMatrixHarness({ adminIds = 'telegram:100,max:888', existingDbPath = null, dirOverride = null } = {}) {
  const dir = dirOverride || fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-qa-matrix-'));
  const dbPath = existingDbPath || path.join(dir, 'matrix.db');
  const tgCalls = [];
  const maxCalls = [];
  let nowMs = Date.parse('2026-12-17T06:00:00Z'); // 13:00 Asia/Novokuznetsk

  const spyFetch = async (url, init = {}) => {
    const urlStr = String(url);
    let parsedBody = null;
    if (typeof init.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    if (urlStr.includes('api.telegram.org')) {
      const m = urlStr.match(/\/bot[^/]+\/([^/?]+)/);
      tgCalls.push({
        method: m ? m[1] : 'unknown',
        chatId: parsedBody?.chat_id !== undefined ? String(parsedBody.chat_id) : null,
        text: typeof parsedBody?.text === 'string' ? parsedBody.text : '',
        body: parsedBody,
      });
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: tgCalls.length } };
        },
        async text() {
          return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } });
        },
      };
    }
    if (urlStr.includes('platform-api.max.ru')) {
      const u = new URL(urlStr);
      maxCalls.push({
        method: init.method || 'GET',
        path: u.pathname,
        userId: u.searchParams.get('user_id'),
        text: typeof parsedBody?.text === 'string' ? parsedBody.text : '',
        body: parsedBody,
      });
      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { body: { mid: `max-mid-${maxCalls.length}` } } };
        },
        async text() {
          return JSON.stringify({ message: { body: { mid: `max-mid-${maxCalls.length}` } } });
        },
      };
    }
    throw new Error(`Unexpected external fetch in qaFullMatrix: ${urlStr}`);
  };

  const config = {
    port: 0,
    dataDir: dir,
    databaseUrl: `file:${dbPath}`,
    sessionSecret: 'matrix-test-secret',
    adminPasscode: 'matrix-pass-26',
    adminIds: parseAdminIds(adminIds),
    telegramBotToken: 'tg-matrix-token',
    maxBotToken: 'max-matrix-token',
    maxBotUsername: 'lyubo_matrix_bot',
    maxApiBase: 'https://platform-api.max.ru',
    miniAppUrl: 'https://klimitai.github.io/SHAYRMA/',
    publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
    botWebhookSecret: 'matrix-hook-secret',
    telegramWebhookSecret: 'matrix-tg-secret',
    maxWebhookSecret: 'matrix-max-secret',
    botMode: 'none',
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };

  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');

  const server = http.createServer();
  const runtime = await createServerApp({
    server,
    config,
    fetchFn: spyFetch,
    nowFn: () => new Date(nowMs),
    serveStatic: true,
    frontendDistDir: distDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    dir,
    dbPath,
    baseUrl,
    config,
    runtime,
    tgCalls,
    maxCalls,
    advanceMs(ms) {
      nowMs += ms;
    },
    async close() {
      await runtime.close().catch(() => {});
      await new Promise((resolve) => server.close(resolve));
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe('QA Matrix — Migrations, SQLite PRAGMAs, Concurrency Races, Webhooks, Security & CORS', () => {
  it('migrates legacy orders schema without issued_at/cancel_reason/idempotency_key, enforces PRAGMAs, and preserves existing rows', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-legacy-orders-'));
    const dbPath = path.join(dir, 'legacy-orders.db');

    // Initialize current DB first, then downgrade `orders` to omit migrated columns while inserting pre-existing rows
    const bootstrapSrv = await startMatrixHarness({ existingDbPath: dbPath, dirOverride: dir });
    await bootstrapSrv.close();

    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE orders_legacy (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_number INTEGER NOT NULL UNIQUE,
        source TEXT NOT NULL,
        platform TEXT NOT NULL,
        platform_user_id TEXT NOT NULL,
        user_id INTEGER,
        customer_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        fulfillment TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        status TEXT NOT NULL DEFAULT 'pending',
        requested_wait_minutes INTEGER NOT NULL,
        extra_delay_minutes INTEGER NOT NULL DEFAULT 0,
        estimated_ready_at TEXT,
        total_price_rub INTEGER NOT NULL,
        comment TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL,
        inventory_deducted INTEGER NOT NULL DEFAULT 0,
        cancel_stock_action TEXT NOT NULL DEFAULT 'none',
        shift_date TEXT,
        staff_notifications_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        accepted_at TEXT,
        ready_at TEXT,
        cancelled_at TEXT
      );
      INSERT INTO orders_legacy (
        order_number, source, platform, platform_user_id, customer_name, phone,
        fulfillment, payment_method, status, requested_wait_minutes, total_price_rub,
        items_json, shift_date, created_at
      ) VALUES
        (901, 'telegram', 'telegram', '301', 'Иван', '89990001101', 'pickup', 'cash', 'pending', 15, 350, '[]', '2026-12-17', '2026-12-17T06:00:00Z'),
        (902, 'max', 'max', '302', 'Ольга', '', 'pickup', 'card', 'preparing', 15, 470, '[]', '2026-12-17', '2026-12-17T06:01:00Z'),
        (903, 'telegram', 'telegram', '303', 'Пётр', '89990001103', 'dine_in', 'cash', 'ready', 15, 390, '[]', '2026-12-17', '2026-12-17T06:02:00Z'),
        (904, 'max', 'max', '304', 'Светлана', '', 'pickup', 'transfer', 'issued', 15, 410, '[]', '2026-12-17', '2026-12-17T06:03:00Z');
      DROP TABLE orders;
      ALTER TABLE orders_legacy RENAME TO orders;
    `);
    raw.close();

    const upgradedSrv = await startMatrixHarness({ existingDbPath: dbPath, dirOverride: dir });
    try {
      const checkDb = new DatabaseSync(dbPath, { readOnly: true });
      const cols = checkDb.prepare('PRAGMA table_info(orders)').all().map((c) => c.name);
      const journalMode = checkDb.prepare('PRAGMA journal_mode').get();
      checkDb.close();

      // busy_timeout and foreign_keys are per-connection PRAGMAs applied by dialect.mjs
      const dialectClient = await openSqlAdapter(`file:${dbPath}`);
      let fkRow;
      let busyRow;
      try {
        fkRow = await dialectClient.get('PRAGMA foreign_keys');
        busyRow = await dialectClient.get('PRAGMA busy_timeout');
      } finally {
        await dialectClient.close();
      }

      assert.ok(cols.includes('issued_at'));
      assert.ok(cols.includes('cancel_reason'));
      assert.ok(cols.includes('idempotency_key'));
      assert.equal(String(journalMode.journal_mode).toLowerCase(), 'wal');
      assert.equal(Number(fkRow.foreign_keys), 1);
      assert.ok(Number(busyRow.timeout ?? busyRow.busy_timeout ?? 0) >= 5000);

      const allOrders = await upgradedSrv.runtime.db.listOrders({ status: 'all' });
      assert.equal(allOrders.length, 4);
      assert.deepEqual(
        allOrders.map((o) => [o.orderNumber, o.status]).sort((a, b) => a[0] - b[0]),
        [
          [901, 'pending'],
          [902, 'preparing'],
          [903, 'ready'],
          [904, 'issued'],
        ],
      );
    } finally {
      await upgradedSrv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prevents duplicate pushes and state corruption on concurrent issue, accept, ready, and cancel races (KDS + TG webhook)', async () => {
    const srv = await startMatrixHarness({ adminIds: 'telegram:100,max:888' });
    try {
      // Auth TG customer 501, TG admin 100, MAX admin 888
      const [custAuth, tgAdminAuth, maxAdminAuth] = await Promise.all([
        reqJson(srv.baseUrl, '/api/auth/session', {
          method: 'POST',
          body: { platform: 'telegram', initData: buildSignedInitData(srv.config.telegramBotToken, { id: 501, first_name: 'Гонка' }) },
        }),
        reqJson(srv.baseUrl, '/api/auth/session', {
          method: 'POST',
          body: { platform: 'telegram', initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }) },
        }),
        reqJson(srv.baseUrl, '/api/auth/session', {
          method: 'POST',
          body: { platform: 'max', initData: buildSignedInitData(srv.config.maxBotToken, { id: 888, first_name: 'Шеф MAX' }) },
        }),
      ]);
      const custToken = custAuth.data.token;
      const tgAdminToken = tgAdminAuth.data.token;
      const maxAdminToken = maxAdminAuth.data.token;

      // 1. Create order -> race accept x2 -> ONLY 1 "принят в работу" push!
      const o1 = (await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: {
          phone: '89991112233',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          idempotencyKey: 'race-accept-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      })).data.order;

      srv.tgCalls.length = 0;
      const [acc1, acc2] = await Promise.all([
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/accept`, { method: 'POST', token: maxAdminToken }),
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/accept`, { method: 'POST', token: tgAdminToken }),
      ]);
      assert.equal(acc1.status, 200);
      assert.equal(acc2.status, 200);
      await srv.runtime.notifications.drain(3000);
      const acceptPushes = srv.tgCalls.filter((c) => c.chatId === '501' && /принят в работу/i.test(c.text));
      assert.equal(acceptPushes.length, 1, `Expected 1 preparing push, got ${acceptPushes.length}`);

      // 2. Race markOrderReady x2 -> ONLY 1 stock deduction & ONLY 1 "Заказ готов" push!
      const chickenBeforeReady = (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      srv.tgCalls.length = 0;
      const [rdy1, rdy2] = await Promise.all([
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/ready`, { method: 'POST', token: maxAdminToken }),
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/ready`, { method: 'POST', token: tgAdminToken }),
      ]);
      assert.equal(rdy1.status, 200);
      assert.equal(rdy2.status, 200);
      assert.equal(
        Number(Boolean(rdy1.data.inventoryDeductedNow)) + Number(Boolean(rdy2.data.inventoryDeductedNow)),
        1,
        'Exactly ONE concurrent /ready call may deduct inventory',
      );
      await srv.runtime.notifications.drain(3000);
      const readyPushes = srv.tgCalls.filter((c) => c.chatId === '501' && /Заказ готов, забирайте/i.test(c.text));
      assert.equal(readyPushes.length, 1, `Expected 1 ready push, got ${readyPushes.length}`);
      assert.equal(
        (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams,
        chickenBeforeReady - 140,
      );

      // 3. Simultaneous issue race: MAX KDS HTTP POST vs Telegram inline callback_query order:<id>:issue!
      srv.tgCalls.length = 0;
      const [httpIssue, tgWebhookIssue] = await Promise.all([
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/issue`, { method: 'POST', token: maxAdminToken }),
        reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, {
          method: 'POST',
          body: {
            update_id: 990001,
            callback_query: {
              id: 'cb-issue-race-1',
              from: { id: 100, first_name: 'Клим' },
              data: `order:${o1.id}:issue`,
            },
          },
        }),
      ]);
      assert.equal(tgWebhookIssue.status, 200);
      await srv.runtime.notifications.drain(3000);
      const issuePushes = srv.tgCalls.filter((c) => c.chatId === '501' && /Заказ.*выдан/i.test(c.text));
      assert.equal(
        issuePushes.length,
        1,
        `Simultaneous issue must send ONLY 1 customer notification (got ${issuePushes.length})`,
      );
      const callbackReplies = srv.tgCalls.filter((c) => c.method === 'answerCallbackQuery');
      assert.equal(callbackReplies.length, 1);
      if (httpIssue.status === 200) {
        assert.match(String(callbackReplies[0].body?.text || ''), /уже выдан/i);
      } else {
        assert.equal(httpIssue.status, 409);
      }
      // Second explicit HTTP /issue must reject with 409
      const thirdIssue = await reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.id}/issue`, {
        method: 'POST',
        token: maxAdminToken,
      });
      assert.equal(thirdIssue.status, 409);

      // 4. Simultaneous ready vs cancel (no stockAction) AND concurrent double cancel
      srv.advanceMs(16 * 60_000);
      const o2 = (await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: {
          phone: '89991112233',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          idempotencyKey: 'race-ready-cancel-2',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      })).data.order;

      srv.tgCalls.length = 0;
      const [rcReady, rcCancel] = await Promise.all([
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o2.id}/ready`, { method: 'POST', token: maxAdminToken }),
        reqJson(srv.baseUrl, `/api/kitchen/orders/${o2.id}/cancel`, {
          method: 'POST',
          token: tgAdminToken,
          body: { cancelReason: 'Гонка' },
        }),
      ]);
      await srv.runtime.notifications.drain(3000);
      const afterRaceO2 = (await srv.runtime.db.listOrders({ status: 'all' })).find((o) => o.id === o2.id);
      if (afterRaceO2.status === 'ready') {
        assert.equal(rcReady.status, 200);
        assert.equal(rcCancel.status, 400); // Refused cancel without return/writeoff!
        // Cleanup o2 cleanly via return
        await reqJson(srv.baseUrl, `/api/kitchen/orders/${o2.id}/cancel`, {
          method: 'POST',
          token: tgAdminToken,
          body: { stockAction: 'return', cancelReason: 'Возврат после гонки' },
        });
      } else {
        assert.equal(afterRaceO2.status, 'cancelled');
        assert.equal(rcCancel.status, 200);
        assert.equal(rcReady.status, 409); // Refused ready on cancelled order!
        assert.equal(srv.tgCalls.filter((c) => c.chatId === '501' && /Заказ готов/i.test(c.text)).length, 0);
      }

      // Concurrent cancel x2 on cancelled o2 -> 409 and zero duplicate cancel notification
      srv.tgCalls.length = 0;
      const cAgain = await reqJson(srv.baseUrl, `/api/kitchen/orders/${o2.id}/cancel`, {
        method: 'POST',
        token: tgAdminToken,
        body: { stockAction: 'return', cancelReason: 'Повтор' },
      });
      assert.equal(cAgain.status, 409);
      await srv.runtime.notifications.drain(2000);
      assert.equal(srv.tgCalls.filter((c) => c.chatId === '501').length, 0);
    } finally {
      await srv.close();
      srv.cleanup();
    }
  });

  it('enforces CORS origin policy, webhook secrets, update deduplication, malformed JSON 400, price tampering, and admin CRUD endpoints', async () => {
    const srv = await startMatrixHarness({ adminIds: 'telegram:100,max:888' });
    try {
      // CORS allowed origins (MAX, Telegram, VK, GitHub Pages, custom reverse proxy X-Forwarded-Host) vs denied origins
      for (const origin of [
        'https://klimitai.github.io',
        'https://max.ru',
        'https://web.max.ru',
        'https://dev.max.ru',
        'https://oneme.ru',
        'https://vk.com',
        'https://vk.ru',
        'https://web.telegram.org',
        'https://telegram.org',
        'https://t.me',
      ]) {
        const opt = await fetch(`${srv.baseUrl}/api/orders`, {
          method: 'OPTIONS',
          headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers':
              'Content-Type,Authorization,X-Idempotency-Key,Idempotency-Key,x-init-data,x-platform,x-max-init-data,x-telegram-init-data,X-Request-Id',
          },
        });
        assert.equal(opt.status, 204, `CORS preflight failed for ${origin}`);
        assert.equal(opt.headers.get('access-control-allow-origin'), origin);
        assert.notEqual(opt.headers.get('access-control-allow-origin'), '*');
        assert.equal(opt.headers.get('access-control-allow-credentials'), 'true');
        assert.match(String(opt.headers.get('vary') || ''), /Origin/i);
      }

      // Dynamic same-origin match behind Amvera reverse proxy (X-Forwarded-Host)
      const proxyOpt = await fetch(`${srv.baseUrl}/api/orders`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://custom-proxy.example',
          'X-Forwarded-Host': 'custom-proxy.example',
          'Access-Control-Request-Method': 'POST',
        },
      });
      assert.equal(proxyOpt.status, 204);
      assert.equal(proxyOpt.headers.get('access-control-allow-origin'), 'https://custom-proxy.example');
      assert.equal(proxyOpt.headers.get('access-control-allow-credentials'), 'true');

      // Disallowed origins and Origin: null must return 403 JSON on preflight /api/* (NEVER fall through to 200 HTML)
      for (const badOrigin of ['https://evil-site.example', 'null']) {
        const badOpt = await fetch(`${srv.baseUrl}/api/orders`, {
          method: 'OPTIONS',
          headers: { Origin: badOrigin, 'Access-Control-Request-Method': 'POST' },
        });
        assert.equal(badOpt.status, 403, `Expected 403 on disallowed preflight origin ${badOrigin}`);
        assert.equal(badOpt.headers.get('access-control-allow-origin'), null);
      }

      // Security / CORP / CSP headers compatibility with MAX & Telegram WebViews
      const rootRes = await fetch(`${srv.baseUrl}/`);
      assert.equal(rootRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
      assert.equal(rootRes.headers.get('x-frame-options'), null);
      assert.match(String(rootRes.headers.get('content-security-policy') || ''), /frame-ancestors[^;]*max\.ru/i);
      assert.match(String(rootRes.headers.get('content-security-policy') || ''), /connect-src[^;]*https:/i);

      // Error responses (400 malformed JSON, 401, 403, 404) MUST preserve CORS + CORP headers for allowed MAX origins!
      const err400 = await fetch(`${srv.baseUrl}/api/orders`, {
        method: 'POST',
        headers: { Origin: 'https://web.max.ru', 'Content-Type': 'application/json' },
        body: '{broken',
      });
      assert.equal(err400.status, 400);
      assert.equal(err400.headers.get('access-control-allow-origin'), 'https://web.max.ru');
      assert.equal(err400.headers.get('cross-origin-resource-policy'), 'cross-origin');

      const err401 = await fetch(`${srv.baseUrl}/api/orders`, {
        method: 'POST',
        headers: { Origin: 'https://klimitai.github.io', 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(err401.status, 401);
      assert.equal(err401.headers.get('access-control-allow-origin'), 'https://klimitai.github.io');

      const err404 = await fetch(`${srv.baseUrl}/api/non-existent-route`, {
        headers: { Origin: 'https://max.ru' },
      });
      assert.equal(err404.status, 404);
      assert.equal(err404.headers.get('access-control-allow-origin'), 'https://max.ru');

      // Bad webhook secrets -> 403
      assert.equal(
        (await reqJson(srv.baseUrl, '/api/webhooks/telegram/wrong-secret', { method: 'POST', body: { update_id: 1 } })).status,
        403,
      );
      assert.equal(
        (await reqJson(srv.baseUrl, '/api/webhooks/max/wrong-secret', { method: 'POST', body: { update_type: 'bot_started' } })).status,
        403,
      );

      // Malformed JSON -> 400 without crashing server
      const badJsonOrder = await reqJson(srv.baseUrl, '/api/orders', { method: 'POST', rawBody: '{broken-json' });
      assert.equal(badJsonOrder.status, 400);
      const badJsonHook = await reqJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, {
        method: 'POST',
        rawBody: '{"unterminated":',
      });
      assert.equal(badJsonHook.status, 400);
      assert.equal((await reqJson(srv.baseUrl, '/api/health')).status, 200);

      // Webhook duplicate update_id & mid deduplication
      srv.tgCalls.length = 0;
      const tgDupPayload = {
        update_id: 88001,
        message: { chat: { id: 600 }, from: { id: 600, first_name: 'Гость' }, text: '/id' },
      };
      assert.equal((await reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, { method: 'POST', body: tgDupPayload })).status, 200);
      assert.equal((await reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, { method: 'POST', body: tgDupPayload })).status, 200);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(srv.tgCalls.filter((c) => c.chatId === '600' && /Ваш ID/.test(c.text)).length, 1);

      srv.maxCalls.length = 0;
      const maxDupPayload = {
        update_type: 'message_created',
        message: {
          sender: { user_id: 601, name: 'Макс Юзер', is_bot: false },
          recipient: { chat_id: 601 },
          body: { mid: 'dup-mid-1', text: '/id' },
        },
      };
      assert.equal((await reqJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, { method: 'POST', body: maxDupPayload })).status, 200);
      assert.equal((await reqJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, { method: 'POST', body: maxDupPayload })).status, 200);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(srv.maxCalls.filter((c) => c.userId === '601' && /Ваш ID/.test(c.text)).length, 1);

      // Admin CRUD: Addon update, Drink update, Stopped item server guard, Tampered price ignore, Orders filter, BlackBox/Backups
      const adminToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'telegram', initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }) },
      })).data.token;
      const custToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'max', initData: buildSignedInitData(srv.config.maxBotToken, { id: 602, first_name: 'Тест' }) },
      })).data.token;

      assert.equal((await reqJson(srv.baseUrl, '/api/admin/addons/cheese', {
        method: 'PUT',
        token: adminToken,
        body: { name: 'Сыр Чеддер', priceRub: 75, inStopList: false },
      })).status, 200);
      assert.equal((await reqJson(srv.baseUrl, '/api/admin/drinks/tea', {
        method: 'PUT',
        token: adminToken,
        body: { name: 'Чай Авторский', priceRub: 95, inStopList: true },
      })).status, 200);

      // Ordering stopped drink must fail with 400!
      const stoppedOrder = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'drink', itemId: 'tea', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(stoppedOrder.status, 400);

      // Ordering with tampered totalPriceRub must ignore spoofed client price & compute from DB (350 + 75 = 425)
      const honestOrder = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          totalPriceRub: 1,
          idempotencyKey: 'price-tamper-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: ['cheese'], removedIngredients: [], unitPriceRub: 1 }],
        },
      });
      assert.equal(honestOrder.status, 201);
      assert.equal(honestOrder.data.order.totalPriceRub, 425);

      const ordersList = await reqJson(srv.baseUrl, '/api/admin/orders?status=all', { token: adminToken });
      assert.equal(ordersList.status, 200);
      assert.ok(ordersList.data.orders.some((o) => o.id === honestOrder.data.order.id));

      const bb = await reqJson(srv.baseUrl, '/api/admin/blackbox', { token: adminToken });
      assert.equal(bb.status, 200);
      assert.equal(bb.data.enabled, true);
      assert.ok(Array.isArray(bb.data.snapshots));
      assert.ok(Array.isArray(bb.data.journal));

      // Simultaneous bidirectional TG <-> MAX live sync: MAX order hits TG & MAX Cook + TG & MAX Admin via WS & notifications!
      await reqJson(srv.baseUrl, '/api/admin/drinks/tea', {
        method: 'PUT',
        token: adminToken,
        body: { name: 'Чай Авторский', priceRub: 95, inStopList: false },
      });
      await reqJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: adminToken,
        body: { platform: 'telegram', platformUserId: '710', firstName: 'Повар TG', role: 'cook' },
      });
      await reqJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: adminToken,
        body: { platform: 'max', platformUserId: '720', firstName: 'Повар MAX', role: 'cook' },
      });
      const tgCookToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'telegram', initData: buildSignedInitData(srv.config.telegramBotToken, { id: 710, first_name: 'Повар TG' }) },
      })).data.token;
      const maxCookToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'max', initData: buildSignedInitData(srv.config.maxBotToken, { id: 720, first_name: 'Повар MAX' }) },
      })).data.token;
      const maxAdminToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'max', initData: buildSignedInitData(srv.config.maxBotToken, { id: 888, first_name: 'Шеф MAX' }) },
      })).data.token;
      const tgCustToken = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'telegram', initData: buildSignedInitData(srv.config.telegramBotToken, { id: 730, first_name: 'Клиент TG' }) },
      })).data.token;

      const wsBase = srv.baseUrl.replace('http', 'ws');
      const staffSockets = await Promise.all(
        [adminToken, tgCookToken, maxCookToken, maxAdminToken].map(
          (tok) =>
            new Promise((resolve) => {
              const events = [];
              const ws = new WebSocket(`${wsBase}/ws?token=${encodeURIComponent(tok)}`);
              ws.on('message', (raw) => events.push(JSON.parse(String(raw))));
              ws.once('open', () => resolve({ ws, events }));
            }),
        ),
      );
      await new Promise((r) => setTimeout(r, 40));

      const maxCust2Token = (await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'max', initData: buildSignedInitData(srv.config.maxBotToken, { id: 603, first_name: 'Тест MAX 2' }) },
      })).data.token;

      srv.tgCalls.length = 0;
      srv.maxCalls.length = 0;
      // 1) Cross-origin MAX checkout -> hits ALL 4 staff sockets (TG Admin, TG Cook, MAX Cook, MAX Admin) + both bots!
      const crossMaxOrder = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxCust2Token,
        headers: { Origin: 'https://klimitai.github.io', 'X-Idempotency-Key': 'cross-max-ws-1' },
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(crossMaxOrder.status, 201);
      assert.equal(crossMaxOrder.headers.get('access-control-allow-origin'), 'https://klimitai.github.io');
      await srv.runtime.notifications.drain(3000);
      await new Promise((r) => setTimeout(r, 60));

      for (const s of staffSockets) {
        assert.ok(
          s.events.some((e) => e.event === 'order:created' && e.payload?.order?.id === crossMaxOrder.data.order.id),
          'Every TG and MAX cook/admin WS must immediately receive MAX order:created',
        );
      }
      assert.ok(srv.tgCalls.some((c) => c.chatId === '710'), 'TG cook notified of MAX order');
      assert.ok(srv.maxCalls.some((c) => c.userId === '720'), 'MAX cook notified of MAX order');
      assert.ok(srv.maxCalls.some((c) => c.userId === '888'), 'MAX admin notified of MAX order');

      // 2) TG checkout -> hits MAX Cook & MAX Admin immediately via WS + notifications!
      const tgOrder = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgCustToken,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          idempotencyKey: 'tg-to-max-ws-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(tgOrder.status, 201);
      await srv.runtime.notifications.drain(3000);
      await new Promise((r) => setTimeout(r, 60));
      for (const s of staffSockets) {
        assert.ok(
          s.events.some((e) => e.event === 'order:created' && e.payload?.order?.id === tgOrder.data.order.id),
          'Every TG and MAX cook/admin WS must immediately receive TG order:created',
        );
      }
      for (const s of staffSockets) s.ws.close();
    } finally {
      await srv.close();
      srv.cleanup();
    }
  });

  it('auto-falls back Telegram bot from stalled webhook to long-polling without losing /start updates while keeping MAX webhook', async () => {
    const publicUrl = 'https://shayrma-viktor1993.msk1.amvera.tech';
    const webhookUrl = `${publicUrl}/api/webhooks/telegram/sec-tg`;
    let infoChecks = 0;
    let deletedWebhook = false;
    let drainedUpdate = null;

    const fakeFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('api.telegram.org')) {
        if (u.endsWith('/getMe')) {
          return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 1, username: 'tg_test' } }) };
        }
        if (u.endsWith('/getWebhookInfo')) {
          infoChecks += 1;
          // 1st check: empty/healthy so setWebhook runs; 2nd check: stalled with Connection timed out
          const stalled = infoChecks >= 2;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              result: stalled
                ? { url: webhookUrl, pending_update_count: 1, last_error_message: 'Connection timed out' }
                : { url: '', pending_update_count: 0 },
            }),
          };
        }
        if (u.endsWith('/deleteWebhook')) {
          const body = JSON.parse(String(init.body || '{}'));
          assert.equal(body.drop_pending_updates, false);
          deletedWebhook = true;
          return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
        }
        if (u.endsWith('/getUpdates')) {
          if (!drainedUpdate) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                ok: true,
                result: [{ update_id: 42, message: { chat: { id: 999 }, from: { id: 999 }, text: '/start' } }],
              }),
            };
          }
          await new Promise((r) => setTimeout(r, 80));
          return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
      }

      if (u.endsWith('/me')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ user_id: 777, username: 'max_test' }) };
      }
      if (u.endsWith('/subscriptions')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ subscriptions: [{ url: `${publicUrl}/api/webhooks/max/sec-max` }] }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ success: true }) };
    };

    const workers = startBotWorkers({
      config: {
        botMode: 'webhook',
        publicUrl,
        miniAppUrl: publicUrl,
        telegramBotToken: 'tg-tok',
        maxBotToken: 'max-tok',
        botWebhookSecret: 'sec-base',
        telegramWebhookSecret: 'sec-tg',
        maxWebhookSecret: 'sec-max',
        maxApiBase: 'https://platform-api.max.ru',
      },
      botHandler: {
        async handleTelegramUpdate(u) {
          drainedUpdate = u;
        },
        async handleMaxUpdate() {},
      },
      fetchFn: fakeFetch,
      webhookHealthIntervalMs: 30,
    });

    try {
      for (let i = 0; i < 40 && !drainedUpdate; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const st = workers.getStatus();
      assert.equal(deletedWebhook, true);
      assert.equal(drainedUpdate?.message?.text, '/start');
      assert.equal(st.telegram.mode, 'polling');
      assert.equal(st.max.mode, 'webhook');
      assert.equal(st.effectiveMode, 'polling+webhook');
    } finally {
      workers.stop();
    }
  });

  it('auto-falls back immediately on startup when Telegram webhook has recent timeout even if pending_update_count is 0', async () => {
    const publicUrl = 'https://shayrma-viktor1993.msk1.amvera.tech';
    const webhookUrl = `${publicUrl}/api/webhooks/telegram/sec-tg`;
    let deletedOnBoot = false;
    let calledSetWebhook = false;

    const fakeFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('api.telegram.org')) {
        if (u.endsWith('/getMe')) {
          return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 1, username: 'tg_boot' } }) };
        }
        if (u.endsWith('/getWebhookInfo')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              result: {
                url: webhookUrl,
                pending_update_count: 0,
                last_error_date: Math.floor(Date.now() / 1000) - 120,
                last_error_message: 'Connection timed out',
              },
            }),
          };
        }
        if (u.endsWith('/setWebhook')) {
          calledSetWebhook = true;
          return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
        }
        if (u.endsWith('/deleteWebhook')) {
          deletedOnBoot = true;
          return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
        }
        if (u.endsWith('/getUpdates')) {
          await new Promise((r) => setTimeout(r, 80));
          return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
      }
      if (u.endsWith('/me')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ user_id: 777, username: 'max_test' }) };
      }
      if (u.endsWith('/subscriptions')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ subscriptions: [{ url: `${publicUrl}/api/webhooks/max/sec-max` }] }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ success: true }) };
    };

    const workers = startBotWorkers({
      config: {
        botMode: 'webhook',
        publicUrl,
        miniAppUrl: publicUrl,
        telegramBotToken: 'tg-tok',
        maxBotToken: 'max-tok',
        botWebhookSecret: 'sec-base',
        telegramWebhookSecret: 'sec-tg',
        maxWebhookSecret: 'sec-max',
        maxApiBase: 'https://platform-api.max.ru',
      },
      botHandler: { async handleTelegramUpdate() {}, async handleMaxUpdate() {} },
      fetchFn: fakeFetch,
      webhookHealthIntervalMs: 30,
    });

    try {
      for (let i = 0; i < 40 && !deletedOnBoot; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const st = workers.getStatus();
      assert.equal(deletedOnBoot, true);
      assert.equal(calledSetWebhook, false);
      assert.equal(st.telegram.mode, 'polling');
      assert.equal(st.max.mode, 'webhook');
    } finally {
      workers.stop();
    }
  });

  it('prevents duplicate MAX fallback links on timeout while falling back cleanly on 400 and deduping timestamped messages', async () => {
    const calls = [];
    const upsertCalls = [];
    const makeHandler = (sendMode) =>
      createBotUpdateHandler({
        db: {
          async upsertPlatformUser(u) {
            upsertCalls.push(u);
            return { ...u, id: 1, role: 'guest' };
          },
        },
        config: {
          botMode: 'webhook',
          publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
          miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
          maxBotToken: 'max-tok',
          maxApiBase: 'https://platform-api.max.ru',
          buildTimestamp: '123456',
        },
        orderService: {},
        notifications: { clearBlockedRecipient() {} },
        maxBotContext: { appTarget: 'se1000009221_bot', contactId: 640032598 },
        fetchFn: async (url, init = {}) => {
          const body = init.body ? JSON.parse(String(init.body)) : null;
          calls.push({ url: String(url), body });
          if (sendMode === 'timeout_first' && body?.attachments?.[0]?.payload?.buttons?.[0]?.[0]?.type === 'open_app') {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            throw err;
          }
          if (sendMode === 'reject_400' && body?.attachments?.[0]?.payload?.buttons?.[0]?.[0]?.type === 'open_app') {
            return { ok: false, status: 400, text: async () => 'Invalid open_app' };
          }
          return { ok: true, status: 200, text: async () => '{}' };
        },
      });

    // 1. Timeout on open_app (status=0) must NOT spam fallback link, AND missing mid still dedups by uid+ts
    const hTimeout = makeHandler('timeout_first');
    const msgUpdate = {
      update_type: 'message_created',
      timestamp: 1797840000000,
      message: {
        sender: { user_id: 63516058, name: 'Test', is_bot: false },
        recipient: { chat_id: 63516058 },
        body: { text: '/start' },
      },
    };
    await hTimeout.handleMaxUpdate(msgUpdate);
    await hTimeout.handleMaxUpdate(msgUpdate); // duplicate without mid -> ignored
    assert.equal(calls.length, 1, 'Expected single open_app attempt without duplicate fallback link on timeout or retry');

    // 2. Explicit 400 rejection on open_app MUST trigger fallback link cleanly
    calls.length = 0;
    const h400 = makeHandler('reject_400');
    await h400.handleMaxUpdate({
      update_type: 'message_created',
      message: {
        sender: { user_id: 63516058, name: 'Test', is_bot: false },
        recipient: { chat_id: 63516058 },
        body: { mid: 'm-400-1', text: '/start' },
      },
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.attachments[0].payload.buttons[0][0].type, 'link');
  });

  it('starts server/src/index.mjs directly from repo root (Amvera PID 1 entrypoint), serves /api/health telemetry, and shuts down cleanly', async () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-pid1-'));
    // Find free ephemeral port first
    const probeServer = http.createServer();
    await new Promise((r) => probeServer.listen(0, '127.0.0.1', r));
    const port = probeServer.address().port;
    await new Promise((r) => probeServer.close(r));

    const child = spawn(process.execPath, ['server/src/index.mjs'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: tmpDir,
        DATABASE_URL: `file:${path.join(tmpDir, 'pid1.db')}`,
        BOT_MODE: 'none',
        SESSION_SECRET: 'pid1-test-secret',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let logs = '';
    child.stdout.on('data', (d) => { logs += d.toString(); });
    child.stderr.on('data', (d) => { logs += d.toString(); });

    try {
      let healthJson = null;
      for (let i = 0; i < 40; i += 1) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/health`);
          if (res.ok) {
            healthJson = await res.json();
            break;
          }
        } catch {
          // Wait until listening
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(healthJson, `PID 1 server did not come up in time. Logs:\n${logs}`);
      assert.equal(healthJson.ok, true);
      assert.doesNotMatch(logs, /ExperimentalWarning/i);
      assert.ok(healthJson.memoryRssMb > 0);
      assert.equal(healthJson.notifications?.queueDepth, 0);
      assert.ok('telegramLastOkAt' in (healthJson.notifications || {}));
      assert.ok('maxLastOkAt' in (healthJson.notifications || {}));
    } finally {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 4000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('alerts all TG/MAX admins on server startup and on bot disconnect/recovery transitions', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-alerts-'));
    const srv = http.createServer();
    const sentTg = [];
    const sentMax = [];
    let tgPollCount = 0;

    const fakeFetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('api.telegram.org')) {
        if (u.endsWith('/getMe')) {
          return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 1, username: 'tg_alert' } }) };
        }
        if (u.endsWith('/getUpdates')) {
          tgPollCount += 1;
          if (tgPollCount === 2) {
            throw new Error('Transient TG network drop');
          }
          await new Promise((r) => setTimeout(r, 30));
          return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
        }
        if (u.endsWith('/sendMessage')) {
          sentTg.push(JSON.parse(String(init.body || '{}')));
          return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: sentTg.length } }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
      }
      if (u.endsWith('/me')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ user_id: 777, username: 'max_alert' }) };
      }
      if (u.includes('/updates')) {
        await new Promise((r) => setTimeout(r, 30));
        return { ok: true, status: 200, text: async () => JSON.stringify({ updates: [], marker: 1 }) };
      }
      if (u.includes('/messages?')) {
        sentMax.push({ url: u, body: JSON.parse(String(init.body || '{}')) });
        return { ok: true, status: 200, text: async () => JSON.stringify({ message: { body: { mid: `m-${sentMax.length}` } } }) };
      }
      return { ok: true, status: 200, text: async () => '{}' };
    };

    const runtime = await createServerApp({
      server: srv,
      config: {
        port: 0,
        dataDir: tmpDir,
        databaseUrl: `file:${path.join(tmpDir, 'alerts.db')}`,
        sessionSecret: 'alerts-secret',
        adminPasscode: 'pass',
        adminIds: parseAdminIds('telegram:101,max:202'),
        telegramBotToken: 'tg-tok',
        maxBotToken: 'max-tok',
        maxApiBase: 'https://platform-api.max.ru',
        miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
        publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
        allowedOrigins: [],
        botWebhookSecret: 'sec',
        telegramWebhookSecret: 'sec',
        maxWebhookSecret: 'sec',
        botMode: 'polling',
        devMode: false,
        shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      },
      fetchFn: fakeFetch,
      serveStatic: false,
    });

    try {
      for (let i = 0; i < 40 && (sentTg.length === 0 || sentMax.length === 0); i += 1) {
        await new Promise((r) => setTimeout(r, 40));
      }
      await runtime.notifications.drain(1500);
      assert.ok(sentTg.some((m) => String(m.chat_id) === '101' && /запущен/i.test(m.text)));
      assert.ok(sentMax.some((m) => m.url.includes('user_id=202') && /запущен/i.test(m.body.text)));

      // Verify state transition callbacks on disconnect & recovery directly via startBotWorkers
      const stateEvents = [];
      let polls = 0;
      const w = startBotWorkers({
        config: {
          botMode: 'polling',
          publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
          miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
          telegramBotToken: 'tg-tok',
          maxBotToken: '',
          maxApiBase: 'https://platform-api.max.ru',
        },
        botHandler: { async handleTelegramUpdate() {}, async handleMaxUpdate() {} },
        onBotStateChange: (ev) => stateEvents.push(ev),
        fetchFn: async (u) => {
          const s = String(u);
          if (s.endsWith('/getMe')) return { ok: true, status: 200, json: async () => ({ ok: true, result: { id: 1, username: 't' } }) };
          if (s.endsWith('/getUpdates')) {
            polls += 1;
            if (polls <= 2) throw new Error('TG drop');
            await new Promise((r) => setTimeout(r, 30));
            return { ok: true, status: 200, json: async () => ({ ok: true, result: [] }) };
          }
          return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
        },
      });
      for (let i = 0; i < 60 && stateEvents.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
      }
      w.stop();
      assert.ok(stateEvents.some((e) => e.platform === 'telegram' && e.state === 'down'));
    } finally {
      await runtime.close();
      await new Promise((r) => srv.close(r));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('survives transient SQLite startup lock on WAL open and skips redundant pre_migration snapshots when up to date', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-boot-resilience-'));
    const dbPath = path.join(tmpDir, 'boot.db');

    const holder = new DatabaseSync(dbPath);
    holder.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY);');
    holder.exec('BEGIN EXCLUSIVE');

    const releaseTimer = setTimeout(() => {
      try {
        holder.exec('COMMIT');
      } finally {
        holder.close();
      }
    }, 350);

    try {
      const adapter = await openSqlAdapter(`file:${dbPath}`);
      try {
        const modeRow = await adapter.get('PRAGMA journal_mode;');
        assert.equal(String(modeRow?.journal_mode || '').toLowerCase(), 'wal');
      } finally {
        await adapter.close();
      }

      // First boot creates initial schema + snapshot; second restart on up-to-date schema must skip pre_migration snapshot
      const h1 = await startMatrixHarness({ dirOverride: tmpDir, existingDbPath: path.join(tmpDir, 'app.db') });
      await h1.close();
      const snapDir = path.join(tmpDir, 'stock_snapshots');
      const preMigBefore = fs.readdirSync(snapDir).filter((f) => f.includes('pre_migration'));
      assert.equal(preMigBefore.length, 0);

      const h2 = await startMatrixHarness({ dirOverride: tmpDir, existingDbPath: path.join(tmpDir, 'app.db') });
      await h2.close();
      const preMigAfter = fs.readdirSync(snapDir).filter((f) => f.includes('pre_migration'));
      assert.equal(preMigAfter.length, 0);

      // Dropping a column simulates an older schema version that requires ALTER TABLE migration
      const legacyDb = new DatabaseSync(path.join(tmpDir, 'app.db'));
      legacyDb.exec('ALTER TABLE ingredients DROP COLUMN low_alert_active;');
      legacyDb.close();

      const h3 = await startMatrixHarness({ dirOverride: tmpDir, existingDbPath: path.join(tmpDir, 'app.db') });
      await h3.close();
      const preMigMigrated = fs.readdirSync(snapDir).filter((f) => f.includes('pre_migration'));
      assert.equal(preMigMigrated.length, 1);
    } finally {
      clearTimeout(releaseTimer);
      try {
        holder.close();
      } catch {
        // Ignore if already closed
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Windows antivirus/indexer may hold transient directory lock in os.tmpdir()
      }
    }
  });

  it('enforces full TG/MAX OTP auth lifecycle, 30s spam guard, 5-attempt burn, 5m expiry, 30d HttpOnly cookie persistence across restart, logout, admin exemption, and owner inline block toggles', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-otp-lifecycle-'));
    const dbPath = path.join(tmpDir, 'otp.db');
    let nowMs = new Date('2026-12-17T06:00:00Z').getTime();

    const startOtpServer = async () => {
      const tgCalls = [];
      const maxCalls = [];
      const distDir = path.join(tmpDir, 'dist');
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');

      const fetchSpy = async (url, init = {}) => {
        const u = String(url);
        const body = init.body ? JSON.parse(String(init.body)) : null;
        if (u.includes('api.telegram.org')) {
          const m = u.match(/\/bot[^/]+\/([^/?]+)/);
          tgCalls.push({
            method: m ? m[1] : 'unknown',
            chatId: body?.chat_id !== undefined ? String(body.chat_id) : null,
            messageId: body?.message_id ?? null,
            text: typeof body?.text === 'string' ? body.text : '',
            body,
          });
          return {
            ok: true,
            status: 200,
            async json() {
              return { ok: true, result: { message_id: tgCalls.length } };
            },
            async text() {
              return JSON.stringify({ ok: true, result: { message_id: tgCalls.length } });
            },
          };
        }
        if (u.includes('platform-api.max.ru')) {
          const parsedUrl = new URL(u);
          maxCalls.push({
            method: init.method || 'GET',
            path: parsedUrl.pathname,
            userId: parsedUrl.searchParams.get('user_id'),
            messageId: parsedUrl.searchParams.get('message_id'),
            text: typeof body?.text === 'string' ? body.text : '',
            body,
          });
          return {
            ok: true,
            status: 200,
            async json() {
              return { message: { body: { mid: `max-mid-${maxCalls.length}` } } };
            },
            async text() {
              return JSON.stringify({ message: { body: { mid: `max-mid-${maxCalls.length}` } } });
            },
          };
        }
        throw new Error(`Unexpected fetch in OTP lifecycle test: ${u}`);
      };

      const serverConfig = {
        port: 0,
        dataDir: tmpDir,
        databaseUrl: `file:${dbPath}`,
        sessionSecret: 'otp-matrix-secret',
        adminPasscode: 'otp-pass-26',
        adminIds: parseAdminIds('telegram:100,max:888'),
        telegramBotToken: 'tg-otp-token',
        telegramBotUsername: 'lyubo_tg_otp_bot',
        maxBotToken: 'max-otp-token',
        maxBotUsername: 'lyubo_max_otp_bot',
        maxApiBase: 'https://platform-api.max.ru',
        miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
        publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
        botWebhookSecret: 'otp-hook-sec',
        telegramWebhookSecret: 'otp-tg-sec',
        maxWebhookSecret: 'otp-max-sec',
        botMode: 'none',
        shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      };
      const server = http.createServer();
      const runtime = await createServerApp({
        server,
        config: serverConfig,
        fetchFn: fetchSpy,
        nowFn: () => new Date(nowMs),
        serveStatic: true,
        frontendDistDir: distDir,
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      return {
        baseUrl: `http://127.0.0.1:${addr.port}`,
        config: serverConfig,
        runtime,
        tgCalls,
        maxCalls,
        async close() {
          await runtime.close().catch(() => {});
          await new Promise((resolve) => server.close(resolve));
        },
      };
    };

    const waitForCall = async (arr, pred, timeoutMs = 1500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = arr.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 20));
      }
      return null;
    };

    let srv1 = await startOtpServer();
    let srv2 = null;
    try {
      // 1. Bootstrap exposes botLinks
      const boot = await reqJson(srv1.baseUrl, '/api/bootstrap');
      assert.equal(boot.status, 200);
      assert.equal(boot.data.botLinks?.telegramUsername, 'lyubo_tg_otp_bot');
      assert.equal(boot.data.botLinks?.maxUsername, 'lyubo_max_otp_bot');
      assert.equal(boot.data.me, null);

      // 2. TG challenge -> /start auth_<cid> -> 4-digit code
      const ch1 = await reqJson(srv1.baseUrl, '/api/auth/challenge', {
        method: 'POST',
        body: { platform: 'telegram' },
      });
      assert.equal(ch1.status, 200);
      assert.equal(ch1.data.telegramDeepLink, `https://t.me/lyubo_tg_otp_bot?start=auth_${ch1.data.challengeId}`);

      await reqJson(srv1.baseUrl, `/api/webhooks/telegram/${srv1.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70001,
          message: { chat: { id: 410 }, from: { id: 410, first_name: 'Иван OTP', username: 'ivan_tg' }, text: `/start auth_${ch1.data.challengeId}` },
        },
      });
      const msg1 = await waitForCall(srv1.tgCalls, (c) => c.chatId === '410' && /\d{4}/.test(c.text));
      assert.ok(msg1, 'TG bot must send 4-digit OTP code');
      const code1 = msg1.text.match(/(\d{4})/)[1];

      // 3. 30-second anti-spam guard without burning code1
      nowMs += 5_000;
      srv1.tgCalls.length = 0;
      await reqJson(srv1.baseUrl, `/api/webhooks/telegram/${srv1.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70002,
          message: { chat: { id: 410 }, from: { id: 410, first_name: 'Иван OTP', username: 'ivan_tg' }, text: '/code' },
        },
      });
      const cooldownMsg = await waitForCall(srv1.tgCalls, (c) => c.chatId === '410' && /секунд|Подождите/i.test(c.text));
      assert.ok(cooldownMsg, 'Requesting second OTP within 30s must return cooldown message');

      // 4. After 30s, issuing code2 burns code1 immediately
      nowMs += 31_000;
      srv1.tgCalls.length = 0;
      await reqJson(srv1.baseUrl, `/api/webhooks/telegram/${srv1.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70003,
          message: { chat: { id: 410 }, from: { id: 410, first_name: 'Иван OTP', username: 'ivan_tg' }, text: `/start auth_${ch1.data.challengeId}` },
        },
      });
      const msg2 = await waitForCall(srv1.tgCalls, (c) => c.chatId === '410' && /\d{4}/.test(c.text));
      assert.ok(msg2);
      const code2 = msg2.text.match(/(\d{4})/)[1];

      const oldVerify = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'telegram', code: code1 },
      });
      assert.equal(oldVerify.status, 401, 'Old OTP code1 must burn when code2 is issued');

      // 5. 5 wrong attempts burn code2 (1..4 -> 401, 5th -> 429 exhausted; burned code2 rejected even without challengeId)
      const wrongCode = code2 === '0000' ? '1111' : '0000';
      for (let i = 0; i < 5; i += 1) {
        const failRes = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
          method: 'POST',
          body: { platform: 'telegram', code: wrongCode, challengeId: ch1.data.challengeId },
        });
        assert.equal(failRes.status, i < 4 ? 401 : 429);
        assert.equal(Boolean(failRes.data.exhausted), i === 4);
      }
      const afterExhausted = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'telegram', code: code2 },
      });
      assert.equal(afterExhausted.status, 401, 'Real code2 must fail once 5 wrong attempts burned it');

      // 6. 5-minute TTL expiry
      nowMs += 31_000;
      srv1.tgCalls.length = 0;
      await reqJson(srv1.baseUrl, `/api/webhooks/telegram/${srv1.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70004,
          message: { chat: { id: 410 }, from: { id: 410, first_name: 'Иван OTP', username: 'ivan_tg' }, text: '/code' },
        },
      });
      const msg3 = await waitForCall(srv1.tgCalls, (c) => c.chatId === '410' && /\d{4}/.test(c.text));
      const code3 = msg3.text.match(/(\d{4})/)[1];
      nowMs += 5 * 60_000 + 1000;
      const expiredRes = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'telegram', code: code3 },
      });
      assert.equal(expiredRes.status, 401, 'Expired OTP (>5m) must be rejected');

      // 7. Successful verify sets HttpOnly lyubo_session cookie, single-use burns code4, survives server restart, and /api/auth/logout revokes it
      nowMs += 31_000;
      srv1.tgCalls.length = 0;
      const ch2 = await reqJson(srv1.baseUrl, '/api/auth/challenge', { method: 'POST', body: { platform: 'telegram' } });
      await reqJson(srv1.baseUrl, `/api/webhooks/telegram/${srv1.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70005,
          message: { chat: { id: 410 }, from: { id: 410, first_name: 'Иван OTP', username: 'ivan_tg' }, text: `/start auth_${ch2.data.challengeId}` },
        },
      });
      const msg4 = await waitForCall(srv1.tgCalls, (c) => c.chatId === '410' && /\d{4}/.test(c.text));
      const code4 = msg4.text.match(/(\d{4})/)[1];

      const verifyOk = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'telegram', code: code4, challengeId: ch2.data.challengeId },
      });
      assert.equal(verifyOk.status, 200);
      assert.equal(verifyOk.data.user.platform, 'telegram');
      assert.equal(verifyOk.data.user.platformUserId, '410');
      assert.equal(verifyOk.data.user.username, 'ivan_tg');

      const setCookieHeader = verifyOk.headers.get('set-cookie') || '';
      assert.match(setCookieHeader, /lyubo_session=/);
      assert.match(setCookieHeader, /HttpOnly/i);
      const cookiePair = setCookieHeader.split(';')[0];

      // Single-use: reusing code4 must fail
      const reuseRes = await reqJson(srv1.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'telegram', code: code4, challengeId: ch2.data.challengeId },
      });
      assert.equal(reuseRes.status, 401);

      // Restart server on same SQLite DB -> cookie stays valid (30d persisted session)
      await srv1.close();
      srv1 = null;
      srv2 = await startOtpServer();

      const bootAfterRestart = await reqJson(srv2.baseUrl, '/api/bootstrap', {
        headers: { Cookie: cookiePair },
      });
      assert.equal(bootAfterRestart.status, 200);
      assert.equal(bootAfterRestart.data.me?.platformUserId, '410');
      assert.equal(bootAfterRestart.data.me?.username, 'ivan_tg');

      // MAX bot_started payload challenge
      const maxCh = await reqJson(srv2.baseUrl, '/api/auth/challenge', { method: 'POST', body: { platform: 'max' } });
      await reqJson(srv2.baseUrl, `/api/webhooks/max/${srv2.config.maxWebhookSecret}`, {
        method: 'POST',
        body: {
          update_type: 'bot_started',
          payload: `auth_${maxCh.data.challengeId}`,
          chat_id: 512,
          user: { user_id: 512, name: 'Ольга MAX', username: 'olga_max' },
        },
      });
      const maxOtpMsg = await waitForCall(srv2.maxCalls, (c) => c.userId === '512' && /\d{4}/.test(c.text));
      assert.ok(maxOtpMsg, 'MAX bot_started auth payload must send OTP code');
      const maxCode = maxOtpMsg.text.match(/(\d{4})/)[1];
      const maxVerified = await reqJson(srv2.baseUrl, '/api/auth/code/verify', {
        method: 'POST',
        body: { platform: 'max', code: maxCode, challengeId: maxCh.data.challengeId },
      });
      assert.equal(maxVerified.status, 200);
      assert.equal(maxVerified.data.user.platform, 'max');
      assert.equal(maxVerified.data.user.username, 'olga_max');

      // Logout revokes persistent DB session (cookie & bearer token rejected after logout)
      const logoutRes = await reqJson(srv2.baseUrl, '/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookiePair },
      });
      assert.equal(logoutRes.status, 200);
      const bootAfterLogout = await reqJson(srv2.baseUrl, '/api/bootstrap', {
        headers: { Cookie: cookiePair },
      });
      assert.equal(bootAfterLogout.data.me, null);

      const postOrderAfterLogout = await reqJson(srv2.baseUrl, '/api/orders', {
        method: 'POST',
        token: verifyOk.data.token,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(postOrderAfterLogout.status, 401);

      // 8. Admin exemption + Owner inline bot toggle_block (TG & MAX) + client 403 block
      const tgAdminTok = (await reqJson(srv2.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'telegram', initData: buildSignedInitData(srv2.config.telegramBotToken, { id: 100, first_name: 'Клим', username: 'klim_owner' }) },
      })).data.token;
      await reqJson(srv2.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: { platform: 'max', initData: buildSignedInitData(srv2.config.maxBotToken, { id: 888, first_name: 'Шеф MAX', username: 'max_owner' }) },
      });
      await reqJson(srv2.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: tgAdminTok,
        body: { platform: 'telegram', platformUserId: '710', firstName: 'Повар 710', role: 'cook' },
      });
      srv2.tgCalls.length = 0;
      srv2.maxCalls.length = 0;

      const custOrderRes = await reqJson(srv2.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxVerified.data.token,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          idempotencyKey: 'otp-max-order-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(custOrderRes.status, 201);
      assert.equal(custOrderRes.data.order.platform, 'max');
      assert.equal(custOrderRes.data.order.platformUserId, '512');
      assert.equal(custOrderRes.data.order.customerUsername, 'olga_max');

      await srv2.runtime.notifications.drain(3000);
      await new Promise((r) => setTimeout(r, 60));

      const ownerTgMsg = srv2.tgCalls.find((c) => c.chatId === '100' && /512/.test(c.text));
      assert.ok(ownerTgMsg, 'Owner TG must receive order notification');
      assert.match(ownerTgMsg.text, /MAX/);
      assert.match(ownerTgMsg.text, /@olga_max/);
      assert.match(ownerTgMsg.text, /ID:\s*512/);
      const ownerButtons = ownerTgMsg.body?.reply_markup?.inline_keyboard?.flat() || [];
      assert.ok(
        ownerButtons.some((b) => b.callback_data === `order:${custOrderRes.data.order.id}:toggle_block` && /Заблокировать клиента/.test(b.text)),
        'Owner message must include toggle_block inline button',
      );

      const cookTgMsg = srv2.tgCalls.find((c) => c.chatId === '710' && /512/.test(c.text));
      assert.ok(cookTgMsg, 'Cook TG must receive order notification');
      const cookButtons = cookTgMsg.body?.reply_markup?.inline_keyboard?.flat() || [];
      assert.equal(
        cookButtons.some((b) => String(b.callback_data || '').includes('toggle_block')),
        false,
        'Cook must NOT receive admin-only block button',
      );

      const ownerMaxMsg = srv2.maxCalls.find((c) => c.userId === '888' && /512/.test(c.text));
      assert.ok(ownerMaxMsg, 'Owner MAX must receive order notification');
      assert.ok(
        JSON.stringify(ownerMaxMsg.body || {}).includes('Заблокировать клиента'),
        'Owner MAX notification must include toggle_block button',
      );

      // Cook attempting toggle_block directly via callback must fail
      srv2.tgCalls.length = 0;
      await reqJson(srv2.baseUrl, `/api/webhooks/telegram/${srv2.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70006,
          callback_query: {
            id: 'cb-cook-deny',
            from: { id: 710, first_name: 'Повар' },
            data: `order:${custOrderRes.data.order.id}:toggle_block`,
          },
        },
      });
      const cookDenyAns = await waitForCall(srv2.tgCalls, (c) => c.method === 'answerCallbackQuery');
      assert.match(cookDenyAns?.body?.text || '', /только владелец/i);

      // Owner toggles block in TG -> client 403 exact text & inline button flips to Разблокировать
      srv2.tgCalls.length = 0;
      srv2.maxCalls.length = 0;
      await reqJson(srv2.baseUrl, `/api/webhooks/telegram/${srv2.config.telegramWebhookSecret}`, {
        method: 'POST',
        body: {
          update_id: 70007,
          callback_query: {
            id: 'cb-owner-block',
            from: { id: 100, first_name: 'Клим' },
            data: `order:${custOrderRes.data.order.id}:toggle_block`,
          },
        },
      });
      const blockEdit = await waitForCall(srv2.tgCalls, (c) => c.method === 'editMessageText' && c.chatId === '100');
      assert.ok(blockEdit, 'Owner TG message must edit in-place on toggle_block');
      assert.ok(
        (blockEdit.body?.reply_markup?.inline_keyboard?.flat() || []).some((b) => /Разблокировать клиента/.test(b.text)),
      );
      const maxBlockEdit = await waitForCall(
        srv2.maxCalls,
        (c) => c.method === 'PUT' && c.path === '/messages' && JSON.stringify(c.body || {}).includes('Разблокировать клиента'),
      );
      assert.ok(maxBlockEdit, 'MAX owner message must sync to Разблокировать клиента');

      const blockedOrderRes = await reqJson(srv2.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxVerified.data.token,
        body: {
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(blockedOrderRes.status, 403);
      assert.match(blockedOrderRes.data.error, /^Ваш аккаунт заблокирован для оформления заказов/);

      // Owner toggles unblock via MAX callback -> TG button restores Заблокировать клиента
      await reqJson(srv2.baseUrl, `/api/webhooks/max/${srv2.config.maxWebhookSecret}`, {
        method: 'POST',
        body: {
          update_type: 'message_callback',
          callback: {
            callback_id: 'max-unblock-1',
            payload: `order:${custOrderRes.data.order.id}:toggle_block`,
            user: { user_id: 888, name: 'Шеф MAX' },
          },
        },
      });
      const unblockEdit = await waitForCall(
        srv2.tgCalls,
        (c) => c.method === 'editMessageText' && (c.body?.reply_markup?.inline_keyboard?.flat() || []).some((b) => /Заблокировать клиента/.test(b.text)),
      );
      assert.ok(unblockEdit, 'Owner TG message must flip back to Заблокировать клиента');

      // Admin exemption: TG admin 100 places 2 rapid active orders back-to-back (<1s apart) -> both 201!
      for (const idx of [1, 2]) {
        const admOrd = await reqJson(srv2.baseUrl, '/api/orders', {
          method: 'POST',
          token: tgAdminTok,
          body: {
            fulfillment: 'pickup',
            paymentMethod: 'cash',
            requestedWaitMinutes: 15,
            idempotencyKey: `admin-exempt-${idx}`,
            items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
          },
        });
        assert.equal(admOrd.status, 201, `Admin exemption failed on rapid order #${idx}`);
      }
    } finally {
      await srv1?.close().catch(() => {});
      await srv2?.close().catch(() => {});
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Ignore Windows file lock cleanup warnings
      }
    }
  });
});
