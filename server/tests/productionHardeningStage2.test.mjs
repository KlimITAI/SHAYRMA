import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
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

async function startStage2Harness({
  adminIds = 'telegram:100',
  backupChatId = '',
  getNow = () => new Date('2026-12-17T06:00:00Z'),
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-stage2-'));
  const dbPath = path.join(dir, 'stage2.db');
  const tgCalls = [];
  const maxCalls = [];

  const mockFetch = async (url, init = {}) => {
    const urlStr = String(url);
    let body = null;
    if (typeof init.body === 'string') {
      body = JSON.parse(init.body);
    } else if (init.body && typeof init.body.get === 'function') {
      const doc = init.body.get('document');
      body = {
        isFormData: true,
        chat_id: init.body.get('chat_id'),
        caption: init.body.get('caption'),
        filename: doc?.name || 'document',
        size: doc?.size || 0,
      };
    }

    if (urlStr.includes('api.telegram.org')) {
      tgCalls.push({ url: urlStr, body });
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

    maxCalls.push({ url: urlStr, body });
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
    sessionSecret: 'stage2-session-secret',
    adminPasscode: 'pass-stage2',
    adminIds: parseAdminIds(adminIds),
    telegramBotToken: 'tg-stage2-token',
    maxBotToken: 'max-stage2-token',
    maxBotUsername: 'lyubo_stage2_bot',
    maxApiBase: 'https://platform-api.max.ru',
    backupChatId,
    miniAppUrl: 'https://shayrma-viktor1993.msk1.amvera.tech/',
    publicUrl: 'https://shayrma-viktor1993.msk1.amvera.tech',
    botWebhookSecret: 'stage2-hook-secret',
    telegramWebhookSecret: 'stage2-hook-secret',
    maxWebhookSecret: 'stage2-hook-secret',
    botMode: 'none',
    buildTimestamp: '1797510000',
    shop: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  };

  const server = http.createServer();
  const runtime = await createServerApp({
    server,
    config,
    fetchFn: mockFetch,
    nowFn: () => getNow(),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    dir,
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

async function reqJson(baseUrl, route, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return {
    status: res.status,
    data: text ? JSON.parse(text) : null,
  };
}

describe('Production Hardening Stage 2 — Pause, Limits, Blacklist, Watchdog, Autofill & Telegram Backups', () => {
  it('enforces online pause for TG/MAX while allowing window orders and auto-resuming on timer expiry', async () => {
    let now = new Date('2026-12-17T06:00:00Z');
    const srv = await startStage2Harness({ getNow: () => now });
    let staffWs;
    let guestWs;
    const staffMsgs = [];
    const guestMsgs = [];

    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      const tgGuest = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 701, first_name: 'Ольга' }),
        },
      });
      const maxGuest = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'max',
          initData: buildSignedInitData(srv.config.maxBotToken, { id: 801, first_name: 'Павел' }),
        },
      });

      staffWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(adminToken)}`);
      guestWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(tgGuest.data.token)}`);
      await Promise.all([
        new Promise((r) => staffWs.once('open', r)),
        new Promise((r) => guestWs.once('open', r)),
      ]);
      staffWs.on('message', (raw) => staffMsgs.push(JSON.parse(String(raw))));
      guestWs.on('message', (raw) => guestMsgs.push(JSON.parse(String(raw))));

      const pauseRes = await reqJson(srv.baseUrl, '/api/kitchen/online-pause', {
        method: 'POST',
        token: adminToken,
        body: { minutes: 15, reason: 'Очередь у окна' },
      });
      assert.equal(pauseRes.status, 200);
      assert.equal(pauseRes.data.settings.onlinePaused, true);
      assert.equal(pauseRes.data.settings.pauseReason, 'Очередь у окна');

      await new Promise((r) => setTimeout(r, 50));
      assert.ok(guestMsgs.some((m) => m.event === 'settings:updated' && m.payload?.settings?.onlinePaused === true));
      assert.ok(staffMsgs.some((m) => m.event === 'settings:updated' && m.payload?.settings?.onlinePaused === true));

      const healthRes = await reqJson(srv.baseUrl, '/api/health');
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.data.ok, true);
      assert.equal(healthRes.data.db, 'ok');
      assert.equal(healthRes.data.onlinePaused, true);
      assert.ok(Number.isFinite(healthRes.data.uptime));

      const baseOrder = {
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      };

      const tgBlocked = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgGuest.data.token,
        body: { ...baseOrder, idempotencyKey: 'pause-tg-1' },
      });
      assert.equal(tgBlocked.status, 423);
      assert.match(tgBlocked.data.error, /паузе/i);

      const maxBlocked = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: maxGuest.data.token,
        body: { ...baseOrder, idempotencyKey: 'pause-max-1' },
      });
      assert.equal(maxBlocked.status, 423);

      // Window order passes during online pause
      const winRes = await reqJson(srv.baseUrl, '/api/kitchen/orders/window', {
        method: 'POST',
        token: adminToken,
        body: {
          customerName: 'Окно',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          comment: '',
          items: baseOrder.items,
        },
      });
      assert.equal(winRes.status, 201);

      // Advance clock past 15-minute pause & trigger watchdog tick -> auto-resumes!
      now = new Date(now.getTime() + 16 * 60_000);
      const tickSummary = await srv.runtime.runWatchdogTick();
      assert.equal(tickSummary.pauseCleared, true);

      const afterHealth = await reqJson(srv.baseUrl, '/api/health');
      assert.equal(afterHealth.data.onlinePaused, false);

      const tgResumed = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: tgGuest.data.token,
        body: { ...baseOrder, idempotencyKey: 'pause-tg-after-1' },
      });
      assert.equal(tgResumed.status, 201);
    } finally {
      if (staffWs?.readyState <= 1) staffWs.close();
      if (guestWs?.readyState <= 1) guestWs.close();
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });

  it('enforces 1 active order, 15m cooldown, admin exemption, large-order badge threshold, blacklist, and profile autofill', async () => {
    let now = new Date('2026-12-17T06:00:00Z');
    const srv = await startStage2Harness({ getNow: () => now });

    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      const customerAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, {
            id: 702,
            first_name: 'Sergey',
            username: 'sergey_tg',
          }),
        },
      });
      const custToken = customerAuth.data.token;

      const makeOrderBody = (idx, qty = 1) => ({
        customerName: 'Сергей Иванов',
        phone: '+79997776655',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        idempotencyKey: `limit-${idx}`,
        items: [{ kind: 'shawarma', itemId: 'lyubo-kazachya', quantity: qty, addonIds: [], removedIngredients: [] }],
      });

      // Order 1 (large >= 3000: 7 * 470 = 3290 RUB) -> verify large order warning, username, ID & block inline button
      srv.tgCalls.length = 0;
      const ord1 = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody(1, 7),
      });
      assert.equal(ord1.status, 201);
      assert.equal(ord1.data.order.customerName, 'Сергей Иванов');
      assert.equal(ord1.data.order.customerUsername, 'sergey_tg');

      await new Promise((r) => setTimeout(r, 60));
      assert.ok(srv.tgCalls.some((c) => /КРУПНЫЙ ЗАКАЗ/i.test(c.body?.text || '')));
      assert.ok(srv.tgCalls.some((c) => /@sergey_tg/i.test(c.body?.text || '') && /ID: 702/.test(c.body?.text || '')));
      assert.ok(
        srv.tgCalls.some((c) =>
          JSON.stringify(c.body?.reply_markup || {}).includes('Заблокировать клиента'),
        ),
      );

      // Order 2 immediately -> blocked by strict 1 active order limit (409)
      const ord2ActiveBlocked = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody(2, 1),
      });
      assert.equal(ord2ActiveBlocked.status, 409);
      assert.match(ord2ActiveBlocked.data.error, /активный заказ/i);

      // Re-auth with TG initData containing old first_name -> savedName and phone stay intact
      const reAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 702, first_name: 'Sergey' }),
        },
      });
      assert.equal(reAuth.data.user.savedName, 'Сергей Иванов');
      assert.equal(reAuth.data.user.phone, '+79997776655');

      // Mark order 1 ready & close shift (moves ready -> issued, freeing active slot)
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord1.data.order.id}/ready`, {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      const closeRes = await reqJson(srv.baseUrl, '/api/admin/shifts/close', {
        method: 'POST',
        token: adminToken,
        body: { force: true },
      });
      assert.equal(closeRes.status, 200);
      assert.equal(closeRes.data.autoArchivedCount, 1);

      // Immediately after issued within 15 minutes -> rejected with 429 cooldown & remaining minutes!
      const ord2Cooldown = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody('2-cooldown', 1),
      });
      assert.equal(ord2Cooldown.status, 429);
      assert.match(ord2Cooldown.data.error, /15 минут/i);
      assert.match(ord2Cooldown.data.error, /Подождите ещё \d+ мин/i);

      // Admin IS exempt from 15-minute cooldown & can place back-to-back test orders cleanly
      const adminOrd1 = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: adminToken,
        body: makeOrderBody('admin-1', 1),
      });
      const adminOrd2 = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: adminToken,
        body: makeOrderBody('admin-2', 1),
      });
      assert.equal(adminOrd1.status, 201);
      assert.equal(adminOrd2.status, 201);

      // Advance clock +16 minutes -> customer can order again!
      now = new Date(now.getTime() + 16 * 60_000);
      const ord2Allowed = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody('2-retry', 1),
      });
      assert.equal(ord2Allowed.status, 201);
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord2Allowed.data.order.id}/cancel`, {
        method: 'POST',
        token: adminToken,
        body: {},
      });

      // Admin blocks customer -> rejected with 403 exact phrase
      const blockRes = await reqJson(srv.baseUrl, '/api/admin/customers/telegram/702/block', {
        method: 'PATCH',
        token: adminToken,
        body: { blocked: true, reason: 'Не забрал заказ' },
      });
      assert.equal(blockRes.status, 200);
      assert.equal(blockRes.data.user.isBlocked, true);

      const listRes = await reqJson(srv.baseUrl, '/api/admin/customers?blockedOnly=true', {
        token: adminToken,
      });
      assert.equal(listRes.data.customers.length, 1);
      assert.equal(listRes.data.customers[0].blockedReason, 'Не забрал заказ');

      now = new Date(now.getTime() + 16 * 60_000);
      const whileBlocked = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody('blocked-1', 1),
      });
      assert.equal(whileBlocked.status, 403);
      assert.match(whileBlocked.data.error, /Ваш аккаунт заблокирован для оформления заказов/i);

      // Admin unblocks customer -> order passes again
      const unblockRes = await reqJson(srv.baseUrl, '/api/admin/customers/telegram/702/block', {
        method: 'PATCH',
        token: adminToken,
        body: { blocked: false },
      });
      assert.equal(unblockRes.data.user.isBlocked, false);

      const afterUnblock = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: makeOrderBody('unblocked-1', 1),
      });
      assert.equal(afterUnblock.status, 201);
    } finally {
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });

  it('watchdog alerts once on pending > 5m, auto-archives ready > 4h without double-deducting stock, and sends Telegram backup to BACKUP_CHAT_ID', async () => {
    let now = new Date('2026-12-17T06:00:00Z');
    const srv = await startStage2Harness({
      backupChatId: '-100555666777',
      getNow: () => now,
    });
    let staffWs;
    const staffEvents = [];

    try {
      await new Promise((r) => setTimeout(r, 40));
      assert.ok(
        srv.tgCalls.some(
          (c) =>
            String(c.body?.chat_id) === '-100555666777' &&
            /Сервер Любо-Шаурма запущен/i.test(c.body?.text || ''),
        ),
      );

      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      const custAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 703, first_name: 'Мария' }),
        },
      });
      const custToken = custAuth.data.token;

      staffWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(adminToken)}`);
      await new Promise((r) => staffWs.once('open', r));
      staffWs.on('message', (raw) => staffEvents.push(JSON.parse(String(raw))));

      const ordRes = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custToken,
        body: {
          customerName: 'Мария',
          phone: '89992223344',
          fulfillment: 'pickup',
          paymentMethod: 'transfer',
          requestedWaitMinutes: 15,
          comment: '',
          idempotencyKey: 'wdog-1',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(ordRes.status, 201);
      const orderId = ordRes.data.order.id;

      // Advance +6 min -> two consecutive watchdog ticks must send EXACTLY 1 overdue alert
      now = new Date(now.getTime() + 6 * 60_000);
      srv.tgCalls.length = 0;
      const t1 = await srv.runtime.runWatchdogTick();
      const t2 = await srv.runtime.runWatchdogTick();
      await new Promise((r) => setTimeout(r, 60));

      assert.equal(t1.overdueCount, 1);
      assert.equal(t2.overdueCount, 0);
      assert.equal(staffEvents.filter((m) => m.event === 'order:overdue').length, 1);
      const overdueTgAlerts = srv.tgCalls.filter((c) => /висит непринятым/i.test(c.body?.text || ''));
      assert.equal(overdueTgAlerts.length, 1);

      // Mark order ready -> deducts inventory once
      const stockBefore = (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      await reqJson(srv.baseUrl, `/api/kitchen/orders/${orderId}/ready`, {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      const stockAfterReady = (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      assert.ok(stockAfterReady < stockBefore);

      // Advance +4h 5m -> watchdog transitions ready -> issued WITHOUT touching inventory
      now = new Date(now.getTime() + (4 * 60 + 5) * 60_000);
      const t3 = await srv.runtime.runWatchdogTick();
      assert.equal(t3.archivedCount, 1);

      const stockAfterArchive = (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;
      assert.equal(stockAfterArchive, stockAfterReady);

      const ordAfter = await srv.runtime.db.getOrderById(orderId);
      assert.equal(ordAfter.status, 'issued');
      assert.equal(ordAfter.autoClosed, true);

      // Trigger manual Telegram backup upload (must send SQLite .db + latest.json to BACKUP_CHAT_ID and remove tmp file)
      srv.tgCalls.length = 0;
      const sendBackupRes = await reqJson(srv.baseUrl, '/api/admin/backups/send-telegram', {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(sendBackupRes.status, 200);
      assert.equal(sendBackupRes.data.sentCount, 1);
      assert.equal(sendBackupRes.data.blackBoxIncluded, true);

      const docCalls = srv.tgCalls.filter((c) => c.url.endsWith('/sendDocument'));
      assert.equal(docCalls.length, 2);
      assert.equal(docCalls[0].body.chat_id, '-100555666777');
      assert.match(docCalls[0].body.caption, /Заказов за день: 1 · Выручка: 350 ₽/);
      assert.equal(docCalls[1].body.chat_id, '-100555666777');

      // Verify no temp lyubo-tg-*.db files lingered in os.tmpdir()
      const leftoverTmp = fs
        .readdirSync(os.tmpdir())
        .filter((f) => f.startsWith(`lyubo-tg-`) && f.endsWith(`_${process.pid}.db`));
      assert.equal(leftoverTmp.length, 0);

      // Verify 23:55 local scheduler triggers daily_2355 backup + Telegram upload once per day
      now = new Date('2026-12-17T16:55:00Z'); // 23:55 Asia/Novokuznetsk (UTC+7)
      srv.tgCalls.length = 0;
      srv.runtime.backupService.stop();
      srv.runtime.backupService.startDailySchedule(25);
      await new Promise((r) => setTimeout(r, 90));
      srv.runtime.backupService.stop();
      const scheduledDocs = srv.tgCalls.filter((c) => c.url.endsWith('/sendDocument'));
      assert.equal(scheduledDocs.length, 2);
      assert.match(scheduledDocs[0].body.caption, /23:55/);
    } finally {
      if (staffWs?.readyState <= 1) staffWs.close();
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });

  it('supports manual issue flow without double stock deduction, stores cancelReason, pushes serverNow, and syncs live RBAC WS', async () => {
    const srv = await startStage2Harness({ adminIds: 'telegram:100' });
    let workerWs;
    const workerEvents = [];

    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      const workerAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 704, first_name: 'Виктор' }),
        },
      });
      assert.equal(workerAuth.data.user.role, 'guest');

      workerWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(workerAuth.data.token)}`);
      await new Promise((r) => workerWs.once('open', r));
      workerWs.on('message', (raw) => workerEvents.push(JSON.parse(String(raw))));

      const grantRes = await reqJson(srv.baseUrl, '/api/admin/staff', {
        method: 'POST',
        token: adminToken,
        body: { platform: 'telegram', platformUserId: '704', firstName: 'Виктор Повар', role: 'cook' },
      });
      assert.equal(grantRes.status, 200);

      await new Promise((r) => setTimeout(r, 60));
      assert.ok(workerEvents.some((e) => e.event === 'user:updated' && e.payload?.user?.role === 'cook'));

      const bootRes = await reqJson(srv.baseUrl, '/api/bootstrap');
      assert.equal(bootRes.status, 200);
      assert.ok(Number.isFinite(Date.parse(bootRes.data.settings.serverNow)));

      const custAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 705, first_name: 'Олег' }),
        },
      });
      const ord1 = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: custAuth.data.token,
        body: {
          phone: '89991110022',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(ord1.status, 201);

      const earlyIssue = await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord1.data.order.id}/issue`, {
        method: 'POST',
        token: workerAuth.data.token,
      });
      assert.equal(earlyIssue.status, 400);

      await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord1.data.order.id}/ready`, {
        method: 'POST',
        token: workerAuth.data.token,
      });
      const stockAfterReady = (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams;

      const kdsList = await reqJson(srv.baseUrl, '/api/kitchen/orders?status=kds', {
        token: workerAuth.data.token,
      });
      assert.ok(kdsList.data.orders.some((o) => o.id === ord1.data.order.id && o.status === 'ready'));

      const issued = await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord1.data.order.id}/issue`, {
        method: 'POST',
        token: workerAuth.data.token,
      });
      assert.equal(issued.status, 200);
      assert.equal(issued.data.order.status, 'issued');
      assert.equal(
        (await srv.runtime.db.listIngredients()).find((i) => i.id === 'chicken').currentGrams,
        stockAfterReady,
      );

      // Cancel with explicit reason includes reason in DB + customer notification (separate customer id=706 to avoid 15m cooldown)
      const cust2Auth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 706, first_name: 'Анна' }),
        },
      });
      const ord2 = await reqJson(srv.baseUrl, '/api/orders', {
        method: 'POST',
        token: cust2Auth.data.token,
        body: {
          phone: '89991110022',
          fulfillment: 'pickup',
          paymentMethod: 'cash',
          requestedWaitMinutes: 15,
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        },
      });
      assert.equal(ord2.status, 201);
      srv.tgCalls.length = 0;
      const cancelled = await reqJson(srv.baseUrl, `/api/kitchen/orders/${ord2.data.order.id}/cancel`, {
        method: 'POST',
        token: workerAuth.data.token,
        body: { cancelReason: 'Закончились ингредиенты' },
      });
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.data.order.cancelReason, 'Закончились ингредиенты');
      await srv.runtime.notifications.drain(3000);
      assert.ok(srv.tgCalls.some((c) => c.body?.chat_id === '706' && /Закончились ингредиенты/.test(c.body?.text || '')));

      // Revoking staff role pushes immediate downgrade event via WS
      await reqJson(srv.baseUrl, '/api/admin/staff/telegram/704', {
        method: 'DELETE',
        token: adminToken,
      });
      await new Promise((r) => setTimeout(r, 60));
      assert.ok(workerEvents.some((e) => e.event === 'user:updated' && e.payload?.user?.role === 'guest'));
    } finally {
      if (workerWs?.readyState <= 1) workerWs.close();
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });

  it('serializes concurrent SQLite transactions safely and validates invalid IDs and inputs', async () => {
    const srv = await startStage2Harness({ adminIds: 'telegram:100' });
    try {
      const adminAuth = await reqJson(srv.baseUrl, '/api/auth/session', {
        method: 'POST',
        body: {
          platform: 'telegram',
          initData: buildSignedInitData(srv.config.telegramBotToken, { id: 100, first_name: 'Клим' }),
        },
      });
      const adminToken = adminAuth.data.token;

      // Fire 12 concurrent SQLite write & read transactions simultaneously across async awaits
      const concurrentResults = await Promise.all([
        ...Array.from({ length: 6 }, (_, idx) =>
          reqJson(srv.baseUrl, '/api/kitchen/orders/window', {
            method: 'POST',
            token: adminToken,
            body: {
              customerName: `Окно-${idx}`,
              fulfillment: 'pickup',
              paymentMethod: 'cash',
              requestedWaitMinutes: 15,
              items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
            },
          }),
        ),
        ...Array.from({ length: 6 }, () =>
          reqJson(srv.baseUrl, '/api/kitchen/stock', { token: adminToken }),
        ),
      ]);

      for (const res of concurrentResults.slice(0, 6)) {
        assert.equal(res.status, 201);
        assert.ok(res.data.order?.id > 0);
      }
      for (const res of concurrentResults.slice(6)) {
        assert.equal(res.status, 200);
        assert.ok(Array.isArray(res.data.ingredients));
      }

      // Invalid order ID returns 400 cleanly
      const badOrder = await reqJson(srv.baseUrl, '/api/kitchen/orders/not-a-number/ready', {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      assert.equal(badOrder.status, 400);

      // Invalid non-empty reconciliation quantity returns 400 instead of wiping actuals
      const badReconcile = await reqJson(srv.baseUrl, '/api/admin/inventory/reconcile', {
        method: 'POST',
        token: adminToken,
        body: { actuals: [{ ingredientId: 'chicken', actualAmount: 'не-число', unit: 'g' }] },
      });
      assert.equal(badReconcile.status, 400);

      // Zero threshold must persist as 0 rather than resetting to 3000
      const zeroThresh = await reqJson(srv.baseUrl, '/api/admin/settings/large-order-threshold', {
        method: 'PATCH',
        token: adminToken,
        body: { thresholdRub: 0 },
      });
      assert.equal(zeroThresh.status, 200);
      assert.equal(zeroThresh.data.largeOrderThresholdRub, 0);
    } finally {
      await srv.close().catch(() => undefined);
      srv.cleanupFiles();
    }
  });
});
