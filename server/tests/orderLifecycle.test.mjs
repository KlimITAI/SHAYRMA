import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabase } from '../src/db/database.mjs';
import { parseAdminIds } from '../src/config/env.mjs';
import { getShopScheduleState } from '../src/services/shopSchedule.mjs';
import { createNotificationService } from '../src/services/notifications.mjs';
import { createOrderService } from '../src/services/orderService.mjs';

function makeTempDb(adminIds = 'telegram:9001,max:9002') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-life-'));
  return createDatabase({
    databaseUrl: `file:${path.join(dir, 'life.db')}`,
    adminIds: parseAdminIds(adminIds),
    shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  });
}

describe('Shop hours cutoff, messenger routing, and order lifecycle', () => {
  it('allows online orders at 20:39 and blocks starting at 20:40 local shop time', () => {
    const shopConfig = { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' };
    // Asia/Novokuznetsk is UTC+7: 20:39 local = 13:39 UTC; 20:40 local = 13:40 UTC
    const beforeCutoff = getShopScheduleState(new Date('2026-12-16T13:39:00Z'), shopConfig);
    const atCutoff = getShopScheduleState(new Date('2026-12-16T13:40:00Z'), shopConfig);

    assert.equal(beforeCutoff.isAcceptingOnlineOrders, true);
    assert.equal(atCutoff.isAcceptingOnlineOrders, false);
    assert.match(atCutoff.blockedReason, /20:40/);
  });

  it('routes customer pushes strictly to origin messenger, skips window customer pushes, and updates staff bots', async () => {
    const db = await makeTempDb('telegram:9001,max:9002');
    const calls = [];
    const mockFetch = async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ url, method: init.method || 'GET', body });
      if (url.includes('api.telegram.org')) {
        return {
          ok: true,
          async json() {
            return { ok: true, result: { message_id: calls.length } };
          },
          async text() {
            return '{}';
          },
        };
      }
      return {
        ok: true,
        async json() {
          return { message: { body: { mid: `mid-${calls.length}` } } };
        },
        async text() {
          return JSON.stringify({ message: { body: { mid: `mid-${calls.length}` } } });
        },
      };
    };

    const wsEvents = [];
    const mockHub = {
      broadcastToStaff(event, payload) {
        wsEvents.push({ target: 'staff', event, payload });
      },
      sendToUser(platform, platformUserId, event, payload) {
        wsEvents.push({ target: `${platform}:${platformUserId}`, event, payload });
      },
      broadcastCatalogAndSettings() {},
    };

    try {
      await db.upsertStaffMember({
        platform: 'telegram',
        platformUserId: '555',
        firstName: 'Повар Женя',
        role: 'cook',
      });
      await db.upsertPlatformUser({
        platform: 'telegram',
        platformUserId: '111',
        firstName: 'Гость Олег',
      });

      const notifications = createNotificationService({
        db,
        config: {
          telegramBotToken: 'tg-token',
          maxBotToken: 'max-token',
          maxApiBase: 'https://platform-api.max.ru',
        },
        fetchFn: mockFetch,
      });

      const orderService = createOrderService({
        db,
        hub: mockHub,
        notifications,
        shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      });

      // Place MAX order during open window (15:00 local = 08:00 UTC)
      const maxOrder = await orderService.placeCustomerOrder({
        source: 'max',
        platform: 'max',
        platformUserId: '777',
        customerName: 'Макс Клиент',
        phone: '',
        fulfillment: 'pickup',
        requestedWaitMinutes: 15,
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        now: new Date('2026-12-16T08:00:00Z'),
      });

      // Staff notifications went to TG admin 9001, TG cook 555, MAX admin 9002 (never to guest 111!)
      const staffSendBodies = calls.map((c) => JSON.stringify(c.body));
      assert.ok(staffSendBodies.some((s) => s.includes('9001')));
      assert.ok(staffSendBodies.some((s) => s.includes('555')));
      assert.ok(calls.some((c) => c.url.includes('user_id=9002')));
      assert.ok(!staffSendBodies.some((s) => s.includes('"chat_id":"111"')));

      calls.length = 0;
      await orderService.delayOrder(maxOrder.id, 15);
      // Customer push went ONLY to MAX user 777 with delay message
      const maxCustomerDelay = calls.find(
        (c) => c.url.includes('user_id=777') && JSON.stringify(c.body).includes('увеличено на 15 мин'),
      );
      assert.ok(maxCustomerDelay);
      assert.ok(!calls.some((c) => c.url.includes('api.telegram.org') && String(c.body?.chat_id || '') === '777'));

      calls.length = 0;
      await orderService.markOrderReady(maxOrder.id);
      assert.ok(
        calls.some(
          (c) => c.url.includes('user_id=777') && JSON.stringify(c.body).includes('Заказ готов, забирайте!'),
        ),
      );
      // Staff messages updated via editMessageText / PUT /messages
      assert.ok(calls.some((c) => c.url.includes('editMessageText')));
      assert.ok(calls.some((c) => c.method === 'PUT' && c.url.includes('/messages')));

      // Window order must send zero external customer pushes
      calls.length = 0;
      const windowOrder = await orderService.placeWindowOrder({
        actorUser: { id: 1, platform: 'web', platformUserId: 'admin', role: 'cook' },
        fulfillment: 'pickup',
        requestedWaitMinutes: 15,
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      await orderService.markOrderReady(windowOrder.id);
      assert.ok(!calls.some((c) => JSON.stringify(c.body || {}).includes('Заказ готов, забирайте!')));
    } finally {
      await db.close();
    }
  });

  it('never blocks kitchen actions on slow messenger notifications when awaitNotifications is false', async () => {
    const db = await makeTempDb('telegram:9001');
    const slowFetch = () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, json: async () => ({}), text: async () => '{}' }), 500));
    const notifications = createNotificationService({
      db,
      config: { telegramBotToken: 'tg-token', maxBotToken: '', maxApiBase: 'https://platform-api.max.ru' },
      fetchFn: slowFetch,
    });
    const orderService = createOrderService({
      db,
      hub: { broadcastToStaff() {}, sendToUser() {} },
      notifications,
      shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
      awaitNotifications: false,
    });
    try {
      const startedAt = Date.now();
      const order = await orderService.placeCustomerOrder({
        source: 'telegram',
        platform: 'telegram',
        platformUserId: '777',
        customerName: 'Тест',
        phone: '+79990001122',
        fulfillment: 'pickup',
        requestedWaitMinutes: 15,
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
        now: new Date('2026-12-16T08:00:00Z'),
      });
      const cancelled = await orderService.cancelOrder(order.id);
      assert.equal(cancelled.status, 'cancelled');
      assert.ok(Date.now() - startedAt < 250);
    } finally {
      await db.close();
    }
  });
});
