import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { createServerApp } from '../src/app.mjs';
import { parseAdminIds } from '../src/config/env.mjs';
import { startBotWorkers } from '../src/services/botRunner.mjs';
import { createNotificationService, formatStaffOrderMessage } from '../src/services/notifications.mjs';
import { runRestoreCli } from '../../scripts/restore-stock.mjs';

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

async function startAuditHarness({
  adminIds = 'telegram:100',
  nowIso = '2026-12-17T06:00:00Z',
  customFetch = null,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-audit-'));
  const dbPath = path.join(dir, 'audit.db');
  const tgCalls = [];
  const maxCalls = [];

  const defaultFetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (String(url).includes('api.telegram.org')) {
      tgCalls.push({ url: String(url), body });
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
    maxCalls.push({ url: String(url), body });
    return {
      ok: true,
      status: 200,
      async json() {
        return { message: { body: { mid: `max-${maxCalls.length}` } } };
      },
      async text() {
        return JSON.stringify({ message: { body: { mid: `max-${maxCalls.length}` } } });
      },
    };
  };

  const config = {
    port: 0,
    dataDir: dir,
    databaseUrl: `file:${dbPath}`,
    sessionSecret: 'audit-session-secret-strong',
    adminPasscode: 'pass-audit',
    adminIds: parseAdminIds(adminIds),
    telegramBotToken: 'tg-audit-token',
    maxBotToken: 'max-audit-token',
    maxBotUsername: 'lyubo_audit_bot',
    maxApiBase: 'https://platform-api.max.ru',
    miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech/',
    publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
    botWebhookSecret: 'hook-secret-shared',
    telegramWebhookSecret: 'tg-hook-secret',
    maxWebhookSecret: 'max-hook-secret',
    botMode: 'none',
    buildTimestamp: '1797500000',
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };

  const server = http.createServer();
  const runtime = await createServerApp({
    server,
    config,
    fetchFn: customFetch || defaultFetch,
    nowFn: () => new Date(nowIso),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    dir,
    dbPath,
    baseUrl,
    wsBaseUrl,
    config,
    runtime,
    tgCalls,
    maxCalls,
    async close() {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
    },
    cleanupFiles() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function reqJson(baseUrl, route, { method = 'GET', token = '', body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: res.headers };
}

describe('Final Production Audit — E2E & Resilience', () => {
  it('1 & 2. Handles TG idempotency_key, MAX & Window orders, KDS WS stream, HTML escaping, 429 retry, and 403 mute', async () => {
    const srv = await startAuditHarness({ adminIds: 'telegram:100' });
    const kdsMessages = [];
    let ws;

    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      ws = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(adminToken)}`);
      await new Promise((resolve) => ws.once('open', resolve));
      ws.on('message', (raw) => kdsMessages.push(JSON.parse(String(raw))));

      const tgGuest = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 777, first_name: 'Алексей' }),
        },
      });
      const maxGuest = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 888, first_name: 'Мария' }),
        },
      });

      const orderPayload = {
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'transfer',
        requestedWaitMinutes: 15,
        comment: '<script>alert("xss")</script> & без лука',
        idempotencyKey: 'idem-tg-001',
        items: [{ kind: 'shawarma', itemId: 'lyubo-kazachya', quantity: 1, addonIds: ['cheese'], removedIngredients: [] }],
      };

      const first = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgGuest.data.token,
        body: orderPayload,
      });
      assert.equal(first.status, 201);
      assert.equal(first.data.order.source, 'telegram');
      assert.equal(first.data.order.paymentMethod, 'transfer');

      const duplicate = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgGuest.data.token,
        body: orderPayload,
      });
      assert.equal(duplicate.status, 200);
      assert.equal(duplicate.data.deduplicated, true);
      assert.equal(duplicate.data.order.id, first.data.order.id);

      const maxOrder = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxGuest.data.token,
        body: {
          phone: '89995556677',
          fulfillment: 'dine_in',
          paymentMethod: 'card',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'idem-max-001',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(maxOrder.status, 201);
      assert.equal(maxOrder.data.order.source, 'max');
      assert.equal(maxOrder.data.order.paymentMethod, 'card');

      // Window order via /api/kds alias
      const winOrder = await reqJson(srv.baseUrl, '/api/kds/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Окно',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(winOrder.status, 201);
      assert.equal(winOrder.data.order.source, 'window');

      await new Promise((r) => setTimeout(r, 80));
      const createdEvents = kdsMessages.filter((m) => m.event === 'order:created');
      assert.equal(createdEvents.length, 3); // 1 TG (not 2!), 1 MAX, 1 Window

      // Verify HTML escaping, clickable tel: href, client identity, and length cap on notifications
      const longOrder = {
        orderNumber: 99,
        source: 'telegram',
        platform: 'telegram',
        platformUserId: '777',
        customerUsername: 'bad_user',
        status: 'pending',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        extraDelayMinutes: 0,
        customerName: '<b>Bad</b> & *User*',
        phone: '8 (999) 111-22-33',
        totalPriceRub: 500,
        comment: '<script>x</script> ' + 'A'.repeat(4500),
        items: [{ name: 'Любо <Казачья>', quantity: 1, addons: [], removedIngredients: ['<лук>'] }],
      };
      const htmlMsg = formatStaffOrderMessage(longOrder, 'html');
      assert.match(htmlMsg, /&lt;b&gt;Bad&lt;\/b&gt; &amp; \*User\*/);
      assert.match(htmlMsg, /@bad_user/);
      assert.match(htmlMsg, /ID: 777/);
      assert.match(htmlMsg, /<a href="tel:\+79991112233">8 \(999\) 111-22-33<\/a>/);
      assert.doesNotMatch(htmlMsg, /<script>/);

      // Test queue 429 retry + 403 blocked chat isolation directly on createNotificationService
      let attempt429 = 0;
      const deliveredTo = [];
      const mockQueueFetch = async (url, init = {}) => {
        const body = JSON.parse(init.body || '{}');
        if (body.chat_id === '403') {
          return {
            ok: false,
            status: 403,
            async json() {
              return { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' };
            },
          };
        }
        if (body.chat_id === '429' && attempt429 === 0) {
          attempt429 += 1;
          return {
            ok: false,
            status: 429,
            async json() {
              return { ok: false, error_code: 429, parameters: { retry_after: 0.01 }, description: 'Too Many Requests' };
            },
          };
        }
        deliveredTo.push(body.chat_id);
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, result: { message_id: deliveredTo.length } };
          },
        };
      };

      const notifDb = {
        async listStaffRecipients() {
          return [
            { platform: 'telegram', platformUserId: '403', role: 'admin', firstName: 'Blocked' },
            { platform: 'telegram', platformUserId: '429', role: 'admin', firstName: 'RateLimited' },
            { platform: 'telegram', platformUserId: '200', role: 'cook', firstName: 'Healthy' },
          ];
        },
        async getOrderById() { return null; },
        async saveOrderStaffNotifications() {},
      };
      const notifSvc = createNotificationService({
        db: notifDb,
        config: { telegramBotToken: 't', maxBotToken: '', maxApiBase: '', miniAppUrl: '' },
        fetchFn: mockQueueFetch,
        logger: { warn() {}, error() {} },
      });
      await notifSvc.notifyNewOrderToStaff({
        ...longOrder,
        id: 1,
        platform: 'web',
        platformUserId: 'w1',
        comment: 'X'.repeat(5000),
      });
      await notifSvc.drain(5000);
      assert.equal(attempt429, 1);
      assert.ok(deliveredTo.includes('429'));
      assert.ok(deliveredTo.includes('200'));
      assert.equal(notifSvc.getStats().blockedRecipientsCount, 1);
    } finally {
      ws?.close();
      await srv.close();
      srv.cleanupFiles();
    }
  });

  it('3, 4 & 5. Enforces frozen snapshots, exclusions/add-ons, return vs writeoff on cancel, stop-list, and anti-spam low alerts', async () => {
    const srv = await startAuditHarness({ adminIds: 'telegram:100' });
    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      // Create an order BEFORE changing menu price and recipe
      const frozenOrderRes = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: adminToken,
        body: {
          phone: '89990001122',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'frozen-check-1',
          items: [
            {
              kind: 'shawarma',
              itemId: 'lyubo-kazachya',
              quantity: 1,
              addonIds: ['cheese'], // +35g cheese
              removedIngredients: ['Без маринованного лука'], // skips 25g pickled-onion
            },
          ],
        },
      });
      const frozenOrderId = frozenOrderRes.data.order.id;
      const originalTotalRub = frozenOrderRes.data.order.totalPriceRub;
      assert.equal(originalTotalRub, 470 + 60);

      // Mutate live dish price and recipe chicken grams AFTER order creation
      const mutPriceRes = await reqJson(srv.baseUrl, '/api/admin/menu-items/lyubo-kazachya', {
        method: 'PUT',
        token: adminToken,
        body: {
          name: 'Любо-Казачья',
          category: 'kazachya',
          weightGrams: 560,
          priceRub: 999,
          description: 'Обновлено',
          removableIngredients: ['Без маринованного лука', 'Без помидоров'],
        },
      });
      assert.equal(mutPriceRes.status, 200);

      const mutRecipeRes = await reqJson(srv.baseUrl, '/api/admin/recipes/menu/lyubo-kazachya', {
        method: 'PUT',
        token: adminToken,
        body: {
          rows: [
            { ingredientId: 'lavash', grams: 100, exclusionLabel: null },
            { ingredientId: 'chicken', grams: 500, exclusionLabel: null },
          ],
        },
      });
      assert.equal(mutRecipeRes.status, 200);

      // Check stock before ready: seeded chicken = 6000g, cheese = 2000g, pickled-onion = 1000g
      const readyRes1 = await reqJson(srv.baseUrl, `/api/kitchen/orders/${frozenOrderId}/ready`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(readyRes1.status, 200);
      assert.equal(readyRes1.data.inventoryDeductedNow, true);
      assert.equal(readyRes1.data.order.totalPriceRub, originalTotalRub);

      // Idempotent second ready call must not deduct again
      const readyRes2 = await reqJson(srv.baseUrl, `/api/kitchen/orders/${frozenOrderId}/ready`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(readyRes2.data.inventoryDeductedNow, false);

      let stockAfterReady = await srv.runtime.db.listIngredients();
      const mapAfterReady = new Map(stockAfterReady.map((i) => [i.id, i.currentGrams]));
      // Frozen Kazachya chicken was 280g (NOT 500g!), pickled-onion untouched (1500g), cheese deducted 35g
      assert.equal(mapAfterReady.get('chicken'), 10000 - 280);
      assert.equal(mapAfterReady.get('pickled-onion'), 1500);
      assert.equal(mapAfterReady.get('cheese'), 2000 - 35);

      // Cancel post-deduction with stockAction: 'return' returns exact 280g chicken and 35g cheese
      const cancelReturn = await reqJson(srv.baseUrl, `/api/kitchen/orders/${frozenOrderId}/cancel`, {
        method: 'POST',
        token: adminToken,
        body: { stockAction: 'return' },
      });
      assert.equal(cancelReturn.status, 200);
      let stockAfterReturn = await srv.runtime.db.listIngredients();
      const mapAfterReturn = new Map(stockAfterReturn.map((i) => [i.id, i.currentGrams]));
      assert.equal(mapAfterReturn.get('chicken'), 10000);
      assert.equal(mapAfterReturn.get('cheese'), 2000);

      // Create another order, mark ready, cancel with stockAction: 'writeoff' -> keeps deducted!
      const wOrder = await reqJson(srv.baseUrl, '/api/kds/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Порча',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      await reqJson(srv.baseUrl, `/api/kds/orders/${wOrder.data.order.id}/ready`, { method: 'POST', token: adminToken });
      await reqJson(srv.baseUrl, `/api/kds/orders/${wOrder.data.order.id}/cancel`, {
        method: 'POST',
        token: adminToken,
        body: { stockAction: 'writeoff' },
      });
      const stockAfterWriteoff = await srv.runtime.db.listIngredients();
      const chickenWriteoff = stockAfterWriteoff.find((i) => i.id === 'chicken');
      assert.equal(chickenWriteoff.currentGrams, 10000 - 140);

      // Stop-list blocks order
      await reqJson(srv.baseUrl, '/api/kitchen/stop-list', {
        method: 'PATCH',
        token: adminToken,
        body: { kind: 'menu', id: 'lyubo-klassika', inStopList: true },
      });
      const stoppedRes = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: adminToken,
        body: {
          phone: '89990001122',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(stoppedRes.status, 400);
      await reqJson(srv.baseUrl, '/api/kitchen/stop-list', {
        method: 'PATCH',
        token: adminToken,
        body: { kind: 'menu', id: 'lyubo-klassika', inStopList: false },
      });

      // Anti-spam low-stock alert: set threshold high enough or drain chicken near warningGrams (1200g)
      await reqJson(srv.baseUrl, '/api/admin/inventory/restock', {
        method: 'POST',
        token: adminToken,
        body: { ingredientId: 'chicken', amount: 1250, unit: 'g', mode: 'set_morning' },
      });
      await reqJson(srv.baseUrl, '/api/admin/inventory/chicken/threshold', {
        method: 'PATCH',
        token: adminToken,
        body: { warningGrams: 1200 },
      });

      srv.tgCalls.length = 0;
      const o1 = await reqJson(srv.baseUrl, '/api/kds/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Alert1',
          fulfillment: 'pickup',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${o1.data.order.id}/ready`, { method: 'POST', token: adminToken });
      await srv.runtime.notifications.drain(3000);
      const lowAlertsFirst = srv.tgCalls.filter((c) => String(c.body?.text || '').includes('Низкий остаток на складе'));
      assert.equal(lowAlertsFirst.length, 1);

      // Second ready while still below warningGrams must NOT spam another low-stock alert!
      const o2 = await reqJson(srv.baseUrl, '/api/kds/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Alert2',
          fulfillment: 'pickup',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${o2.data.order.id}/ready`, { method: 'POST', token: adminToken });
      await srv.runtime.notifications.drain(3000);
      const lowAlertsAfterSecond = srv.tgCalls.filter((c) => String(c.body?.text || '').includes('Низкий остаток на складе'));
      assert.equal(lowAlertsAfterSecond.length, 1);

      // Restock above warningGrams resets flag so next cross-below fires again
      await reqJson(srv.baseUrl, '/api/admin/inventory/restock', {
        method: 'POST',
        token: adminToken,
        body: { ingredientId: 'chicken', amount: 450, unit: 'g', mode: 'add' },
      });
      const o3 = await reqJson(srv.baseUrl, '/api/kds/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Alert3',
          fulfillment: 'pickup',
          requestedWaitMinutes: 15,
          comment: '',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${o3.data.order.id}/ready`, { method: 'POST', token: adminToken });
      await srv.runtime.notifications.drain(3000);
      const lowAlertsFinal = srv.tgCalls.filter((c) => String(c.body?.text || '').includes('Низкий остаток на складе'));
      assert.equal(lowAlertsFinal.length, 2);
    } finally {
      await srv.close();
      srv.cleanupFiles();
    }
  });

  it('6, 7 & 8. Verifies shifts warnings, RBAC + superadmin split, webhook secrets & dedup, /id & /link, /api/health, Black Box & CLI restore', async () => {
    const srv = await startAuditHarness({ adminIds: 'telegram:100' });
    let restoreSrvDbPath = srv.dbPath;
    try {
      const superAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const superToken = superAuth.data.token;

      // Create non-env admin + cook + guest
      await reqJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: superToken,
        body: { platform: 'telegram', platformUserId: '200', firstName: 'Оператор', role: 'admin' },
      });
      const opAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 200, first_name: 'Оператор' }),
        },
      });
      const guestAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 300, first_name: 'Гость' }),
        },
      });

      assert.equal((await reqJson(srv.baseUrl, '/api/kds/orders', { token: guestAuth.data.token })).status, 403);
      assert.equal((await reqJson(srv.baseUrl, '/api/admin/orders', { token: guestAuth.data.token })).status, 403);
      assert.equal((await reqJson(srv.baseUrl, '/api/admin/orders', { token: opAuth.data.token })).status, 200);
      // Regular DB admin cannot trigger env-superadmin dangerous endpoints
      assert.equal(
        (
          await reqJson(srv.baseUrl, '/api/admin/blackbox/restore', {
            method: 'POST',
            token: opAuth.data.token,
            body: { dryRun: true },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await reqJson(srv.baseUrl, '/api/admin/clean-start', {
            method: 'POST',
            token: opAuth.data.token,
            body: { confirm: 'CLEAN_START' },
          })
        ).status,
        403,
      );

      // Generate /link code & redeem via Telegram webhook with secret + dedup test
      const linkCodeRes = await reqJson(srv.baseUrl, '/api/admin/staff/link-code', {
        method: 'POST',
        token: superToken,
        body: { role: 'cook', targetName: 'НовыйПовар' },
      });
      assert.equal(linkCodeRes.status, 200);
      const code = linkCodeRes.data.code;

      // Bad secret rejected 403
      const badHook = await reqJson(srv.baseUrl, '/api/webhooks/telegram/wrong-secret', {
        method: 'POST',
        body: { update_id: 1 },
      });
      assert.equal(badHook.status, 403);
      const badHeaderHook = await reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'bad-header' },
        body: { update_id: 1 },
      });
      assert.equal(badHeaderHook.status, 403);

      // Duplicate update_id processed only once
      srv.tgCalls.length = 0;
      const hookPayload = {
        update_id: 5001,
        message: {
          message_id: 11,
          chat: { id: 55511 },
          from: { id: 55511, first_name: 'Иван', username: 'ivan_cook' },
          text: `/link ${code}`,
        },
      };
      const okHook1 = await reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': srv.config.telegramWebhookSecret },
        body: hookPayload,
      });
      const okHook2 = await reqJson(srv.baseUrl, `/api/webhooks/telegram/${srv.config.telegramWebhookSecret}`, {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': srv.config.telegramWebhookSecret },
        body: hookPayload,
      });
      assert.equal(okHook1.status, 200);
      assert.equal(okHook2.status, 200);
      await new Promise((r) => setTimeout(r, 80));

      const linkReplies = srv.tgCalls.filter((c) => c.body?.chat_id === '55511' || c.body?.chat_id === 55511);
      assert.equal(linkReplies.length, 1);
      assert.match(linkReplies[0].body.text, /Профиль успешно привязан/);

      // MAX /id command
      srv.maxCalls.length = 0;
      const maxIdHook = await reqJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, {
        method: 'POST',
        headers: { 'x-max-bot-api-secret': srv.config.maxWebhookSecret },
        body: {
          update_type: 'message_created',
          timestamp: Date.now(),
          message: {
            sender: { user_id: 66622, first_name: 'МаксЮзер' },
            recipient: { chat_id: 66622 },
            body: { mid: 'mid-id-1', text: '/id' },
          },
        },
      });
      assert.equal(maxIdHook.status, 200);
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(srv.maxCalls.some((c) => String(c.body?.text || '').includes('66622')));

      // Shifts warnings & revenue breakdown
      const activeOrd = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: guestAuth.data.token,
        body: {
          phone: '89990001122',
          fulfillment: 'pickup',
          paymentMethod: 'card',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'shift-pending-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(activeOrd.status, 201);

      const closeConflict = await reqJson(srv.baseUrl, '/api/admin/shifts/close', {
        method: 'POST',
        token: superToken,
        body: { force: false },
      });
      assert.equal(closeConflict.status, 409);
      assert.equal(closeConflict.data.unfinishedOrders.length, 1);

      const forceClose = await reqJson(srv.baseUrl, '/api/admin/shifts/close', {
        method: 'POST',
        token: superToken,
        body: { force: true },
      });
      assert.equal(forceClose.status, 200);

      // Complete another card order (fresh customer to respect 15m per-user cooldown) & verify report payment breakdown + unclosed previous shift check
      const paidGuestAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 66699, first_name: 'Гость Карта' }),
        },
      });
      const paidOrd = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: paidGuestAuth.data.token,
        body: {
          phone: '89990001133',
          fulfillment: 'pickup',
          paymentMethod: 'card',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'shift-paid-card-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${paidOrd.data.order.id}/ready`, {
        method: 'POST',
        token: superToken,
      });

      // Update ingredient costPriceRubPerKg & reconcile closing stock -> verify discrepancyCostRub & report metrics
      await reqJson(srv.baseUrl, '/api/admin/inventory/chicken/threshold', {
        method: 'PATCH',
        token: superToken,
        body: { warningGrams: 500, costPriceRubPerKg: 400 },
      });
      const recRes = await reqJson(srv.baseUrl, '/api/admin/inventory/reconcile', {
        method: 'POST',
        token: superToken,
        body: {
          actuals: [{ ingredientId: 'chicken', actualAmount: 9360, unit: 'g' }],
        },
      });
      assert.equal(recRes.status, 200);
      assert.equal(recRes.data.revenue.byPayment.card, 700);
      const chickenRow = recRes.data.ingredients.find((i) => i.id === 'chicken');
      // 10000 - 140 (paidOrd) = 9860 expected, 9360 actual => -500g => -200 RUB at 400 RUB/kg
      assert.equal(chickenRow.discrepancyGrams, -500);
      assert.equal(chickenRow.discrepancyCostRub, -200);

      // Clean-start test: resets orders & shifts while preserving inventory & menu
      const cleanRes = await reqJson(srv.baseUrl, '/api/admin/clean-start', {
        method: 'POST',
        token: superToken,
        body: { confirm: 'CLEAN_START' },
      });
      assert.equal(cleanRes.status, 200);
      const ordersAfterClean = await reqJson(srv.baseUrl, '/api/admin/orders', { token: superToken });
      assert.equal(ordersAfterClean.data.total, 0);
      const ingAfterClean = await srv.runtime.db.listIngredients();
      assert.equal(ingAfterClean.find((i) => i.id === 'chicken').currentGrams, 9860);

      // Backup & Black Box snapshot + /api/health
      const snapRes = await reqJson(srv.baseUrl, '/api/admin/blackbox/snapshot', {
        method: 'POST',
        token: superToken,
      });
      assert.equal(snapRes.status, 200);

      const backupRes = await reqJson(srv.baseUrl, '/api/admin/backups/create', {
        method: 'POST',
        token: superToken,
      });
      assert.equal(backupRes.status, 200);
      assert.ok(fs.existsSync(path.join(srv.dir, 'backups', backupRes.data.fileName)));

      const health = await reqJson(srv.baseUrl, '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.data.ok, true);
      assert.equal(health.data.dbStatus, 'ok');
      assert.equal(health.data.dataWritable, true);
      assert.ok(health.data.lastSnapshotAt);
      assert.ok(health.data.lastBackupAt);

      // Inject unclosed yesterday shift and verify /api/admin/shifts/status surfaces it cleanly
      const sqlitePrev = new DatabaseSync(restoreSrvDbPath);
      sqlitePrev.exec(
        "INSERT INTO shifts (shift_date, status, opened_at) VALUES ('2026-12-16', 'open', '2026-12-16T03:00:00Z')",
      );
      sqlitePrev.close();
      const shiftStatusRes = await reqJson(srv.baseUrl, '/api/admin/shifts/status', { token: superToken });
      assert.equal(shiftStatusRes.status, 200);
      assert.equal(shiftStatusRes.data.unclosedPreviousShifts.length, 1);
      assert.equal(shiftStatusRes.data.unclosedPreviousShifts[0].shiftDate, '2026-12-16');

      // Close server cleanly (captures shutdown snapshot), then simulate SQLite zeroing, & restore CLI!
      await srv.close();

      const sqliteDirect = new DatabaseSync(restoreSrvDbPath);
      sqliteDirect.exec('UPDATE ingredients SET current_grams = 0');
      const zeroedRows = sqliteDirect.prepare('SELECT id, current_grams FROM ingredients').all();
      sqliteDirect.close();

      // Startup integrity check must detect empty stock and protect latest.json
      const startupCheck = srv.runtime.blackBox.verifyStartupStockIntegrity(
        zeroedRows.map((r) => ({ id: r.id, currentGrams: r.current_grams })),
      );
      assert.equal(startupCheck.anomalyDetected, true);
      assert.equal(srv.runtime.blackBox.getStats().latestProtectedFromZeroOverwrite, true);

      // Run standalone CLI restore --dry-run (DB stays zero) then --apply (DB restored to 9860 chicken!)
      const dryRunResult = await runRestoreCli([
        '--dry-run',
        '--data-dir',
        srv.dir,
        '--db',
        `file:${restoreSrvDbPath}`,
      ]);
      assert.equal(dryRunResult.dryRun, true);
      const afterDry = new DatabaseSync(restoreSrvDbPath);
      assert.equal(afterDry.prepare("SELECT current_grams FROM ingredients WHERE id = 'chicken'").get().current_grams, 0);
      afterDry.close();

      const applyResult = await runRestoreCli([
        '--apply',
        '--data-dir',
        srv.dir,
        '--db',
        `file:${restoreSrvDbPath}`,
      ]);
      assert.equal(applyResult.dryRun, false);
      const afterApply = new DatabaseSync(restoreSrvDbPath);
      assert.equal(afterApply.prepare("SELECT current_grams FROM ingredients WHERE id = 'chicken'").get().current_grams, 9860);
      afterApply.close();
      return;
    } finally {
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });

  it('9. Handles concurrent idempotency race, clean 4xx HTTP errors, linked WS delivery, staff dedup, MAX webhook contactId & sub cleanup', async () => {
    const botFetchCalls = [];
    const customFetch = async (url, init = {}) => {
      const urlStr = String(url);
      const method = String(init.method || 'GET').toUpperCase();
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      botFetchCalls.push({ method, url: urlStr, body });

      if (urlStr.includes('api.telegram.org')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, result: urlStr.includes('/getMe') ? { id: 1, username: 'lyubo_audit_bot' } : { message_id: botFetchCalls.length } };
          },
          async text() {
            return JSON.stringify({ ok: true, result: { message_id: botFetchCalls.length } });
          },
        };
      }

      if (urlStr.endsWith('/me')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { user_id: 554433, username: 'lyubo_audit_bot' };
          },
          async text() {
            return JSON.stringify({ user_id: 554433, username: 'lyubo_audit_bot' });
          },
        };
      }

      return {
        ok: true,
        status: 200,
        async json() {
          return { message: { body: { mid: `max-${botFetchCalls.length}` } } };
        },
        async text() {
          return JSON.stringify({ message: { body: { mid: `max-${botFetchCalls.length}` } } });
        },
      };
    };

    const srv = await startAuditHarness({
      adminIds: 'telegram:100,max:9902',
      customFetch,
    });
    let linkedWs;

    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      const guestAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 778, first_name: 'Иван' }),
        },
      });
      const guestToken = guestAuth.data.token;

      // 1) Concurrent double-tap POST /api/orders with same idempotencyKey must not 500
      const racePayload = {
        phone: '89994443322',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        idempotencyKey: 'idem-concurrent-9001',
        items: [{ kind: 'shawarma', itemId: 'lyubo-kazachya', quantity: 1, addonIds: [], removedIngredients: [] }],
      };
      const [resA, resB] = await Promise.all([
        reqJson(srv.baseUrl, '/api/orders', { method: 'POST', token: guestToken, body: racePayload }),
        reqJson(srv.baseUrl, '/api/orders', { method: 'POST', token: guestToken, body: racePayload }),
      ]);
      assert.ok([200, 201].includes(resA.status), `Expected 200/201, got ${resA.status}`);
      assert.ok([200, 201].includes(resB.status), `Expected 200/201, got ${resB.status}`);
      assert.equal(resA.data.order.id, resB.data.order.id);
      assert.ok(resA.data.deduplicated || resB.data.deduplicated || resA.status !== resB.status);

      // 2) Domain errors map to clean 400 / 404 JSON instead of 500
      const stopRes = await reqJson(srv.baseUrl, '/api/kitchen/stop-list', {
        method: 'PATCH',
        token: adminToken,
        body: { kind: 'menu', id: 'lyubo-klassika', inStopList: true },
      });
      assert.equal(stopRes.status, 200);

      const stoppedGuestAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 779, first_name: 'Иван 2' }),
        },
      });
      const stoppedOrderRes = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: stoppedGuestAuth.data.token,
        body: {
          phone: '89994443322',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'idem-stopped-9002',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(stoppedOrderRes.status, 400);
      assert.match(stoppedOrderRes.data.error, /на стопе/i);

      const missingReadyRes = await reqJson(srv.baseUrl, '/api/kitchen/orders/999999/ready', {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      assert.equal(missingReadyRes.status, 404);
      assert.match(missingReadyRes.data.error, /не найден/i);

      // 3) Staff link suppresses ghost .env duplicate and delivers linked WS events
      const linkRes = await reqJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: adminToken,
        body: {
          platform: 'telegram',
          platformUserId: '100',
          firstName: 'Клим',
          role: 'admin',
          linkedMaxId: '9902',
        },
      });
      assert.equal(linkRes.status, 200);

      const staffRes = await reqJson(srv.baseUrl, '/api/admin/staff', { token: adminToken });
      assert.equal(staffRes.status, 200);
      const ghostMaxEnv = staffRes.data.staff.find(
        (m) => m.platform === 'max' && m.platformUserId === '9902' && m.isEnvSuperAdmin,
      );
      assert.equal(ghostMaxEnv, undefined);

      const linkedWsMessages = [];
      linkedWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(adminToken)}`);
      await new Promise((resolve) => linkedWs.once('open', resolve));
      linkedWs.on('message', (raw) => linkedWsMessages.push(JSON.parse(String(raw))));
      await new Promise((r) => setTimeout(r, 40));
      srv.runtime.hub.sendToUser('max', '9902', 'order:linked_ping', { tag: 'linked-ok' });
      await new Promise((r) => setTimeout(r, 50));
      assert.ok(linkedWsMessages.some((m) => m.event === 'order:linked_ping' && m.payload?.tag === 'linked-ok'));

      // 4) MAX webhook resolves /me contactId and sends open_app with contact_id
      botFetchCalls.length = 0;
      const maxHookRes = await reqJson(srv.baseUrl, `/api/webhooks/max/${srv.config.maxWebhookSecret}`, {
        method: 'POST',
        headers: { 'x-max-bot-api-secret': srv.config.maxWebhookSecret },
        body: {
          update_type: 'bot_started',
          chat_id: 9012,
          user: { user_id: 9012, name: 'Мария' },
          timestamp: 1797500099,
        },
      });
      assert.equal(maxHookRes.status, 200);
      await new Promise((r) => setTimeout(r, 80));

      const maxMeCall = botFetchCalls.find((c) => c.url.endsWith('/me'));
      const maxWelcomeCall = botFetchCalls.find((c) => c.url.includes('/messages?user_id=9012'));
      assert.ok(maxMeCall, 'Expected lazy GET /me lookup in MAX webhook handler');
      assert.ok(maxWelcomeCall, 'Expected MAX welcome message after bot_started');
      assert.equal(maxWelcomeCall.body.attachments[0].payload.buttons[0][0].type, 'open_app');
      assert.equal(maxWelcomeCall.body.attachments[0].payload.buttons[0][0].contact_id, 554433);

      // 5) startBotWorkers webhook mode cleans stale MAX subscriptions & avoids duplicate POST /subscriptions
      const subCalls = [];
      const expectedHookUrl = `${srv.config.publicUrl}/api/webhooks/max/${srv.config.maxWebhookSecret}`;
      const workerFetch = async (url, init = {}) => {
        const urlStr = String(url);
        const method = String(init.method || 'GET').toUpperCase();
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        subCalls.push({ method, url: urlStr, body });

        if (urlStr.includes('api.telegram.org')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return { ok: true, result: urlStr.includes('/getMe') ? { id: 1, username: 'lyubo_audit_bot' } : true };
            },
          };
        }
        if (urlStr.endsWith('/me')) {
          return {
            ok: true,
            status: 200,
            async json() {
              return { user_id: 554433, username: 'lyubo_audit_bot' };
            },
            async text() {
              return JSON.stringify({ user_id: 554433, username: 'lyubo_audit_bot' });
            },
          };
        }
        if (method === 'GET' && urlStr.endsWith('/subscriptions')) {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({
                subscriptions: [
                  { url: 'https://stale-tunnel.example/api/webhooks/max/old' },
                  { url: expectedHookUrl },
                ],
              });
            },
          };
        }
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ success: true });
          },
        };
      };

      const workers = startBotWorkers({
        config: { ...srv.config, botMode: 'webhook' },
        botHandler: { handleTelegramUpdate: async () => {}, handleMaxUpdate: async () => {} },
        maxBotContext: {},
        fetchFn: workerFetch,
      });
      await new Promise((r) => setTimeout(r, 80));
      workers.stop();

      const delStale = subCalls.find(
        (c) => c.method === 'DELETE' && c.url.includes(encodeURIComponent('https://stale-tunnel.example/api/webhooks/max/old')),
      );
      const dupPost = subCalls.find((c) => c.method === 'POST' && c.url.endsWith('/subscriptions'));
      assert.ok(delStale, 'Expected stale MAX webhook subscription to be deleted');
      assert.equal(dupPost, undefined, 'Expected no duplicate POST /subscriptions when webhookUrl already exists');
    } finally {
      if (linkedWs && linkedWs.readyState <= 1) linkedWs.close();
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });
});
