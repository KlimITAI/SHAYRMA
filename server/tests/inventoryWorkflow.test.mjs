import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createServerApp } from '../src/app.mjs';
import { parseAdminIds } from '../src/config/env.mjs';
import { createDatabase } from '../src/db/database.mjs';

describe('Extended inventory workflow, migrations, write-offs, reconciliation & recipe weight sync', () => {
  it('migrates legacy SQLite ingredients table cleanly without losing rows', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-migrate-'));
    const dbPath = path.join(dir, 'legacy.db');
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE ingredients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'g',
        morning_grams INTEGER NOT NULL DEFAULT 0,
        added_today_grams INTEGER NOT NULL DEFAULT 0,
        deducted_today_grams INTEGER NOT NULL DEFAULT 0,
        current_grams INTEGER NOT NULL DEFAULT 0,
        shift_date TEXT NOT NULL
      );
      INSERT INTO ingredients (id, name, unit, morning_grams, added_today_grams, deducted_today_grams, current_grams, shift_date)
      VALUES ('lavash', 'Лаваш', 'g', 4500, 0, 0, 4500, '2026-12-17');
    `);
    rawDb.close();

    const db = await createDatabase({
      databaseUrl: `file:${dbPath}`,
      adminIds: parseAdminIds(''),
      shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
    });
    try {
      const ings = await db.listIngredients();
      const lavash = ings.find((i) => i.id === 'lavash');
      assert.ok(lavash);
      assert.equal(lavash.unit, 'pcs');
      assert.equal(lavash.pieceWeightGrams, 90);
      assert.equal(lavash.morningGrams, 4500);
      assert.equal(lavash.manualDeductedTodayGrams, 0);
    } finally {
      await db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports write-offs with reason, cook stock toggle, closing discrepancies, sold-item stats, and auto recipe weight sync', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-inv-api-'));
    const sentMessages = [];
    const mockFetch = async (url, init = {}) => {
      sentMessages.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return {
        ok: true,
        async json() {
          return { ok: true, result: { message_id: sentMessages.length } };
        },
        async text() {
          return '{}';
        },
      };
    };

    const config = {
      port: 0,
      dataDir: dir,
      databaseUrl: `file:${path.join(dir, 'inv.db')}`,
      sessionSecret: 'test-session-secret',
      adminPasscode: 'pass-123',
      adminIds: parseAdminIds('telegram:100'),
      telegramBotToken: 'tg-token',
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
      fetchFn: mockFetch,
      nowFn: () => new Date('2026-12-16T07:00:00Z'),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      await runtime.db.upsertStaffMember({
        platform: 'telegram',
        platformUserId: '200',
        firstName: 'Повар',
        role: 'cook',
      });

      const adminLogin = await fetch(`${baseUrl}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'pass-123' }),
      });
      const adminToken = (await adminLogin.json()).token;

      // Also login cook via web staff? Create session token via db/signSessionToken
      const { signSessionToken } = await import('../src/auth/session.mjs');
      const cookUser = await runtime.db.upsertPlatformUser({
        platform: 'telegram',
        platformUserId: '200',
        firstName: 'Повар',
      });
      const cookToken = signSessionToken(
        { userId: cookUser.id, platform: 'telegram', platformUserId: '200' },
        config.sessionSecret,
      );

      // Cook stock restock denied when disabled
      const deniedCook = await fetch(`${baseUrl}/api/kitchen/stock/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cookToken}` },
        body: JSON.stringify({ ingredientId: 'chicken', amount: 1, unit: 'kg', mode: 'add' }),
      });
      assert.equal(deniedCook.status, 403);

      // Admin enables cook stock entry -> cook can now add lavash in 'pcs'
      await fetch(`${baseUrl}/api/admin/settings/cook-stock`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ cookCanEditStock: true }),
      });
      const allowedCook = await fetch(`${baseUrl}/api/kitchen/stock/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cookToken}` },
        body: JSON.stringify({ ingredientId: 'lavash', amount: 10, unit: 'pcs', mode: 'add' }),
      });
      assert.equal(allowedCook.status, 200);
      const lavashUpdated = (await allowedCook.json()).ingredient;
      assert.equal(lavashUpdated.addedTodayGrams, 900);

      // Write-off without reason must return 400
      const badWriteOff = await fetch(`${baseUrl}/api/admin/inventory/write-off`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ ingredientId: 'chicken', amount: 200, unit: 'g', reason: '' }),
      });
      assert.equal(badWriteOff.status, 400);

      // Valid write-off reduces currentGrams and increments manualDeductedTodayGrams
      const okWriteOff = await fetch(`${baseUrl}/api/admin/inventory/write-off`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ ingredientId: 'chicken', amount: 500, unit: 'g', reason: 'Брак партии' }),
      });
      assert.equal(okWriteOff.status, 200);
      const chickenIng = (await okWriteOff.json()).ingredient;
      assert.equal(chickenIng.manualDeductedTodayGrams, 500);
      assert.equal(chickenIng.expectedGrams, 9500);

      // Save closing reconciliation -> exact discrepancy calculation
      const reconcileRes = await fetch(`${baseUrl}/api/admin/inventory/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          actuals: [{ ingredientId: 'chicken', actualAmount: 9.2, unit: 'kg' }],
        }),
      });
      assert.equal(reconcileRes.status, 200);
      const report = await reconcileRes.json();
      const recChicken = report.ingredients.find((i) => i.id === 'chicken');
      assert.equal(recChicken.actualClosingGrams, 9200);
      assert.equal(recChicken.discrepancyGrams, -300);

      // Place one window order and verify soldByMenuItem breakdown
      const winOrder = await fetch(`${baseUrl}/api/kitchen/orders/window`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cookToken}` },
        body: JSON.stringify({
          fulfillment: 'pickup',
          items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 2, addonIds: [], removedIngredients: [] }],
        }),
      });
      assert.equal(winOrder.status, 201);

      const sendTg = await fetch(`${baseUrl}/api/admin/inventory/send-telegram-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({}),
      });
      assert.equal(sendTg.status, 200);
      const tgResult = await sendTg.json();
      assert.equal(tgResult.sentCount, 1);
      assert.match(tgResult.summaryText, /Любо-Классика: 2 шт/);
      assert.match(tgResult.summaryText, /−300 г|Курица-гриль: -300 г/);

      // Updating recipe grams auto-updates menu item weightGrams on storefront
      const recSave = await fetch(`${baseUrl}/api/admin/recipes/menu/lyubo-klassika`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          rows: [
            { ingredientId: 'lavash', grams: 90, exclusionLabel: null },
            { ingredientId: 'chicken', grams: 180, exclusionLabel: null },
            { ingredientId: 'veg-mix', grams: 80, exclusionLabel: 'Без овощной смеси' },
          ],
        }),
      });
      assert.equal(recSave.status, 200);
      const recBody = await recSave.json();
      assert.equal(recBody.item.weightGrams, 350);
    } finally {
      await runtime.close();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
