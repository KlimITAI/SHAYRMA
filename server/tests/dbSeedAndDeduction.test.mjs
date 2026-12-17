import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDatabase } from '../src/db/database.mjs';
import { parseAdminIds } from '../src/config/env.mjs';

function createTempDb(adminIds = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyubo-test-'));
  const dbPath = path.join(dir, 'test.db');
  return createDatabase({
    databaseUrl: `file:${dbPath}`,
    adminIds: parseAdminIds(adminIds),
    shopConfig: { openHour: 10, closeHour: 21, cutoffMinutes: 20, timezone: 'Asia/Novokuznetsk' },
  });
}

describe('DB seeding, platform user keys, and idempotent recipe deduction', () => {
  it('seeds all 7 dishes, 9 addons, 2 drinks, 16 ingredients, and balanced gram recipes', async () => {
    const db = await createTempDb();
    try {
      const bootstrap = await db.getBootstrapCatalog();
      assert.equal(bootstrap.menuItems.length, 7);
      assert.equal(bootstrap.addons.length, 9);
      assert.equal(bootstrap.drinks.length, 2);

      const ingredients = await db.listIngredients();
      assert.equal(ingredients.length, 16);

      const kazachya = bootstrap.menuItems.find((m) => m.id === 'lyubo-kazachya');
      assert.ok(kazachya);
      const recipes = await db.listRecipes();
      const kazachyaSum = recipes.menuRecipes
        .filter((r) => r.menuItemId === 'lyubo-kazachya')
        .reduce((acc, r) => acc + r.grams, 0);
      assert.equal(kazachyaSum, kazachya.weightGrams);
    } finally {
      await db.close();
    }
  });

  it('isolates users by unique (platform, platform_user_id) pair and assigns ADMIN_IDS', async () => {
    const db = await createTempDb('telegram:777,telegram:@viktor_savelev93,max:888');
    try {
      const tgAdmin = await db.upsertPlatformUser({
        platform: 'telegram',
        platformUserId: '777',
        firstName: 'Владелец TG',
      });
      const tgHandleAdmin = await db.upsertPlatformUser({
        platform: 'telegram',
        platformUserId: '999000',
        firstName: 'Виктор',
        username: 'VIKTOR_SAVELEV93',
      });
      const maxGuestWithSameId = await db.upsertPlatformUser({
        platform: 'max',
        platformUserId: '777',
        firstName: 'Гость MAX',
      });
      const maxAdmin = await db.upsertPlatformUser({
        platform: 'max',
        platformUserId: '888',
        firstName: 'Разраб MAX',
      });

      assert.notEqual(tgAdmin.id, maxGuestWithSameId.id);
      assert.equal(tgAdmin.role, 'admin');
      assert.equal(tgHandleAdmin.role, 'admin');
      assert.equal(maxGuestWithSameId.role, 'guest');
      assert.equal(maxAdmin.role, 'admin');

      const recipients = await db.listStaffRecipients();
      assert.ok(recipients.some((r) => r.platformUserId === '999000'));
      assert.equal(recipients.some((r) => r.platformUserId.startsWith('@')), false);
    } finally {
      await db.close();
    }
  });

  it('deducts grams with add-ons, skips excluded ingredients, and stays idempotent on double ready', async () => {
    const db = await createTempDb('telegram:10');
    try {
      await db.recordIngredientRestock({ ingredientId: 'chicken', gramsDelta: 500, mode: 'add' });
      const before = Object.fromEntries((await db.listIngredients()).map((i) => [i.id, i]));

      const order = await db.createOrder({
        source: 'telegram',
        platform: 'telegram',
        platformUserId: '500',
        customerName: 'Иван',
        phone: '+79990001122',
        fulfillment: 'pickup',
        requestedWaitMinutes: 15,
        items: [
          {
            kind: 'shawarma',
            itemId: 'lyubo-kazachya',
            quantity: 2,
            addonIds: ['double-meat', 'cheese'],
            removedIngredients: ['Без маринованного лука'],
          },
        ],
      });

      // Mark ready twice -> second call must not deduct again
      const firstReady = await db.markOrderReady(order.id);
      assert.equal(firstReady.inventoryDeductedNow, true);
      const secondReady = await db.markOrderReady(order.id);
      assert.equal(secondReady.inventoryDeductedNow, false);

      const after = Object.fromEntries((await db.listIngredients()).map((i) => [i.id, i]));
      // lyubo-kazachya: 280g chicken + double-meat 130g = 410g * 2 = 820g
      assert.equal(before.chicken.currentGrams - after.chicken.currentGrams, 820);
      // cheese addon 35g * 2 = 70g
      assert.equal(before.cheese.currentGrams - after.cheese.currentGrams, 70);
      // pickled-onion excluded -> 0g deducted
      assert.equal(before['pickled-onion'].currentGrams - after['pickled-onion'].currentGrams, 0);
      // report balance: morning + added - deducted === current
      assert.equal(
        after.chicken.morningGrams + after.chicken.addedTodayGrams - after.chicken.deductedTodayGrams,
        after.chicken.currentGrams,
      );
    } finally {
      await db.close();
    }
  });

  it('never deducts inventory when an order is cancelled', async () => {
    const db = await createTempDb();
    try {
      const before = Object.fromEntries((await db.listIngredients()).map((i) => [i.id, i]));
      const order = await db.createOrder({
        source: 'web',
        platform: 'web',
        platformUserId: 'web-1',
        customerName: 'Гость',
        phone: '+79991112233',
        fulfillment: 'dine_in',
        requestedWaitMinutes: 15,
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      await db.cancelOrder(order.id);
      const after = Object.fromEntries((await db.listIngredients()).map((i) => [i.id, i]));
      assert.equal(after.chicken.currentGrams, before.chicken.currentGrams);
      assert.equal(after.chicken.deductedTodayGrams, 0);
    } finally {
      await db.close();
    }
  });
});
