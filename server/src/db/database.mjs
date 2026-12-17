import { isSuperAdminId } from '../config/env.mjs';
import { getShopDateString } from '../services/shopSchedule.mjs';
import { openSqlAdapter } from './dialect.mjs';
import { buildSchemaStatements, ensureSchemaMigrations } from './schema.mjs';
import {
  SEED_ADDON_RECIPES,
  SEED_ADDONS,
  SEED_DRINKS,
  SEED_INGREDIENTS,
  SEED_MENU_ITEMS,
  SEED_MENU_RECIPES,
} from './seedData.mjs';

function normalizeLabel(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function mapMenuItemRow(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    weightGrams: Number(row.weight_grams),
    priceRub: Number(row.price_rub),
    description: row.description,
    removableIngredients: JSON.parse(row.removable_ingredients_json),
    nutrition: JSON.parse(row.nutrition_json),
    nutritionPerPortion: JSON.parse(row.nutrition_per_portion_json),
    isHit: Boolean(row.is_hit),
    isSpicy: Boolean(row.is_spicy),
    isHearty: Boolean(row.is_hearty),
    imageKey: row.image_key,
    imageUrl: row.image_url || null,
    inStopList: Boolean(row.in_stop_list),
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order),
  };
}

function mapIngredientRow(row) {
  const morningGrams = Number(row.morning_grams);
  const addedTodayGrams = Number(row.added_today_grams);
  const deductedTodayGrams = Number(row.deducted_today_grams);
  const manualDeductedTodayGrams = Number(row.manual_deducted_grams || 0);
  const currentGrams = Number(row.current_grams);
  const warningGrams = Number(row.warning_grams || 500);
  const targetGrams = Math.max(warningGrams * 2, Number(row.target_grams || 3000));
  const actualClosingGrams =
    row.actual_closing_grams === null || row.actual_closing_grams === undefined
      ? null
      : Number(row.actual_closing_grams);
  const expectedGrams = morningGrams + addedTodayGrams - deductedTodayGrams - manualDeductedTodayGrams;

  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    pieceWeightGrams: Number(row.piece_weight_grams || 0),
    morningGrams,
    addedTodayGrams,
    deductedTodayGrams,
    manualDeductedTodayGrams,
    currentGrams,
    expectedGrams,
    warningGrams,
    targetGrams,
    actualClosingGrams,
    discrepancyGrams: actualClosingGrams !== null ? actualClosingGrams - expectedGrams : null,
    shiftDate: row.shift_date,
  };
}

function mapOrderRow(row) {
  return {
    id: Number(row.id),
    orderNumber: Number(row.order_number),
    source: row.source,
    status: row.status,
    userId: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
    platform: row.platform,
    platformUserId: row.platform_user_id,
    customerName: row.customer_name || '',
    phone: row.phone || '',
    fulfillment: row.fulfillment,
    requestedWaitMinutes: Number(row.requested_wait_minutes),
    extraDelayMinutes: Number(row.extra_delay_minutes),
    estimatedReadyAt: row.estimated_ready_at || null,
    comment: row.comment || '',
    totalPriceRub: Number(row.total_price_rub),
    items: JSON.parse(row.items_json),
    inventoryDeducted: Boolean(row.inventory_deducted),
    staffNotifications: row.staff_notifications_json ? JSON.parse(row.staff_notifications_json) : [],
    shiftDate: row.shift_date,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at || null,
    readyAt: row.ready_at || null,
    cancelledAt: row.cancelled_at || null,
  };
}

export async function createDatabase({ databaseUrl, adminIds, shopConfig }) {
  const sql = await openSqlAdapter(databaseUrl);
  const nowIso = () => new Date().toISOString();
  const todayStr = (d = new Date()) => getShopDateString(d, shopConfig.timezone);

  async function initSchemaAndSeed() {
    for (const stmt of buildSchemaStatements(sql.dialect)) {
      await sql.exec(stmt);
    }
    await ensureSchemaMigrations(sql);

    const defaultSettings = {
      wait_minutes: '15',
      next_order_number: '104',
      cook_can_edit_stock: '0',
      spot_address_short: 'г. Осинники, ул. Ленина, 106/2',
      spot_pickup_hint: 'ул. Ленина, 106/2, Осинники',
    };
    for (const [key, value] of Object.entries(defaultSettings)) {
      await sql.run(
        `INSERT INTO shop_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`,
        [key, value],
      );
    }

    const existingMenuCount = await sql.get(`SELECT COUNT(*) AS cnt FROM menu_items`);
    if (Number(existingMenuCount?.cnt || 0) === 0) {
      for (const item of SEED_MENU_ITEMS) {
        await sql.run(
          `INSERT INTO menu_items (
            id, name, category, weight_grams, price_rub, description,
            removable_ingredients_json, nutrition_json, nutrition_per_portion_json,
            is_hit, is_spicy, is_hearty, image_key, image_url, in_stop_list, is_active, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`,
          [
            item.id,
            item.name,
            item.category,
            item.weightGrams,
            item.priceRub,
            item.description,
            JSON.stringify(item.removableIngredients),
            JSON.stringify(item.nutrition),
            JSON.stringify(item.nutritionPerPortion),
            item.isHit ? 1 : 0,
            item.isSpicy ? 1 : 0,
            item.isHearty ? 1 : 0,
            item.imageKey,
            null,
            item.sortOrder,
          ],
        );
      }
    }

    const existingAddonCount = await sql.get(`SELECT COUNT(*) AS cnt FROM addons`);
    if (Number(existingAddonCount?.cnt || 0) === 0) {
      for (const addon of SEED_ADDONS) {
        await sql.run(
          `INSERT INTO addons (id, name, price_rub, in_stop_list, is_active, sort_order)
           VALUES (?, ?, ?, 0, 1, ?)`,
          [addon.id, addon.name, addon.priceRub, addon.sortOrder],
        );
      }
    }

    const existingDrinkCount = await sql.get(`SELECT COUNT(*) AS cnt FROM drinks`);
    if (Number(existingDrinkCount?.cnt || 0) === 0) {
      for (const drink of SEED_DRINKS) {
        await sql.run(
          `INSERT INTO drinks (id, name, subtitle, price_rub, in_stop_list, is_active, sort_order)
           VALUES (?, ?, ?, ?, 0, 1, ?)`,
          [drink.id, drink.name, drink.subtitle, drink.priceRub, drink.sortOrder],
        );
      }
    }

    const existingIngCount = await sql.get(`SELECT COUNT(*) AS cnt FROM ingredients`);
    if (Number(existingIngCount?.cnt || 0) === 0) {
      const shiftDate = todayStr();
      for (const ing of SEED_INGREDIENTS) {
        await sql.run(
          `INSERT INTO ingredients (
            id, name, unit, piece_weight_grams, morning_grams, added_today_grams,
            deducted_today_grams, manual_deducted_grams, current_grams, warning_grams, target_grams, shift_date
          ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?)`,
          [
            ing.id,
            ing.name,
            ing.unit || 'g',
            Number(ing.pieceWeightGrams || 0),
            ing.morningGrams,
            ing.morningGrams,
            Number(ing.warningGrams || 500),
            Number(ing.targetGrams || ing.morningGrams || 3000),
            shiftDate,
          ],
        );
      }
    }

    const existingMenuRecipeCount = await sql.get(`SELECT COUNT(*) AS cnt FROM menu_item_recipes`);
    if (Number(existingMenuRecipeCount?.cnt || 0) === 0) {
      for (const rec of SEED_MENU_RECIPES) {
        await sql.run(
          `INSERT INTO menu_item_recipes (menu_item_id, ingredient_id, grams, exclusion_label)
           VALUES (?, ?, ?, ?)`,
          [rec.menuItemId, rec.ingredientId, rec.grams, rec.exclusionLabel],
        );
      }
    }

    const existingAddonRecipeCount = await sql.get(`SELECT COUNT(*) AS cnt FROM addon_recipes`);
    if (Number(existingAddonRecipeCount?.cnt || 0) === 0) {
      for (const rec of SEED_ADDON_RECIPES) {
        await sql.run(
          `INSERT INTO addon_recipes (addon_id, ingredient_id, grams) VALUES (?, ?, ?)`,
          [rec.addonId, rec.ingredientId, rec.grams],
        );
      }
    }
  }

  async function ensureCurrentShift(tx) {
    const shiftDate = todayStr();
    const stale = await tx.all(`SELECT id, current_grams FROM ingredients WHERE shift_date <> ?`, [
      shiftDate,
    ]);
    for (const row of stale) {
      await tx.run(
        `UPDATE ingredients
         SET morning_grams = ?, added_today_grams = 0, deducted_today_grams = 0,
             manual_deducted_grams = 0, actual_closing_grams = NULL, shift_date = ?
         WHERE id = ?`,
        [Number(row.current_grams), shiftDate, row.id],
      );
    }
    return shiftDate;
  }

  await initSchemaAndSeed();

  function effectiveRole(platform, platformUserId, storedRole, username = '') {
    if (isSuperAdminId(adminIds, platform, platformUserId, username)) {
      return 'admin';
    }
    return storedRole || 'guest';
  }

  function mapUserRow(row) {
    const role = effectiveRole(row.platform, row.platform_user_id, row.role, row.username || '');
    return {
      id: Number(row.id),
      platform: row.platform,
      platformUserId: row.platform_user_id,
      username: row.username || '',
      firstName: row.first_name,
      phone: row.phone || '',
      role,
      isEnvSuperAdmin: isSuperAdminId(adminIds, row.platform, row.platform_user_id, row.username || ''),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  return {
    dialect: sql.dialect,

    async getShopSettings() {
      const rows = await sql.all(`SELECT key, value FROM shop_settings`);
      const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      const parsedWait = Number.parseInt(map.wait_minutes || '15', 10);
      return {
        waitMinutes: parsedWait === 30 || parsedWait === 45 ? parsedWait : 15,
        openHour: shopConfig.openHour,
        closeHour: shopConfig.closeHour,
        cutoffMinutes: shopConfig.cutoffMinutes,
        timezone: shopConfig.timezone,
        cookCanEditStock: map.cook_can_edit_stock === '1',
        spotAddressShort: map.spot_address_short || 'г. Осинники, ул. Ленина, 106/2',
        spotPickupHint: map.spot_pickup_hint || 'ул. Ленина, 106/2, Осинники',
      };
    },

    async setCookCanEditStock(enabled) {
      const val = enabled ? '1' : '0';
      await sql.run(
        `INSERT INTO shop_settings (key, value) VALUES ('cook_can_edit_stock', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [val],
      );
      return Boolean(enabled);
    },

    async setGlobalWaitMinutes(minutes) {
      const safe = [15, 30, 45].includes(Number(minutes)) ? Number(minutes) : 15;
      await sql.run(
        `INSERT INTO shop_settings (key, value) VALUES ('wait_minutes', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [String(safe)],
      );
      return safe;
    },

    async upsertPlatformUser({ platform, platformUserId, firstName, username = '', phone = '' }) {
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId);
      const ts = nowIso();
      const existing = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      const resolvedUsername = username || existing?.username || '';
      const resolvedRole = isSuperAdminId(adminIds, normPlatform, normId, resolvedUsername)
        ? 'admin'
        : existing?.role || 'guest';

      if (existing) {
        await sql.run(
          `UPDATE users
           SET first_name = ?, username = ?, phone = COALESCE(NULLIF(?, ''), phone), role = ?, updated_at = ?
           WHERE id = ?`,
          [firstName || existing.first_name, username || existing.username || '', phone, resolvedRole, ts, existing.id],
        );
      } else {
        await sql.run(
          `INSERT INTO users (platform, platform_user_id, username, first_name, phone, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [normPlatform, normId, username || '', firstName || 'Гость', phone || '', resolvedRole, ts, ts],
        );
      }

      const row = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return mapUserRow(row);
    },

    async getUserById(userId) {
      const row = await sql.get(`SELECT * FROM users WHERE id = ?`, [userId]);
      return row ? mapUserRow(row) : null;
    },

    async listStaffRecipients() {
      const dbStaff = (await sql.all(`SELECT * FROM users WHERE role IN ('cook', 'admin')`)).map(
        mapUserRow,
      );
      const seen = new Set(dbStaff.map((u) => `${u.platform}:${u.platformUserId}`));
      const combined = [...dbStaff];
      for (const composite of adminIds) {
        if (seen.has(composite)) continue;
        const [platform, platformUserId] = composite.split(':');
        if (platform !== 'telegram' && platform !== 'max') continue;
        if (!platformUserId || platformUserId.startsWith('@')) continue;
        combined.push({
          id: null,
          platform,
          platformUserId,
          username: '',
          firstName: 'Суперадмин (.env)',
          phone: '',
          role: 'admin',
          isEnvSuperAdmin: true,
        });
      }
      return combined.filter((u) => u.platform === 'telegram' || u.platform === 'max');
    },

    async listStaffDirectory() {
      const rows = await sql.all(
        `SELECT * FROM users WHERE role IN ('cook', 'admin') ORDER BY updated_at DESC`,
      );
      const dbUsers = rows.map(mapUserRow);
      const seen = new Set();
      for (const u of dbUsers) {
        seen.add(`${u.platform}:${u.platformUserId}`);
        if (u.username) {
          seen.add(`${u.platform}:@${u.username.toLowerCase()}`);
        }
      }
      const envAdmins = [];
      for (const composite of adminIds) {
        if (seen.has(composite)) continue;
        const [platform, platformUserId] = composite.split(':');
        envAdmins.push({
          id: null,
          platform,
          platformUserId,
          username: platformUserId.startsWith('@') ? platformUserId.slice(1) : '',
          firstName: 'Суперадмин (.env)',
          phone: '',
          role: 'admin',
          isEnvSuperAdmin: true,
        });
      }
      return [...envAdmins, ...dbUsers];
    },

    async upsertStaffMember({ platform, platformUserId, firstName, role }) {
      const safeRole = role === 'admin' ? 'admin' : 'cook';
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId).trim();
      const ts = nowIso();
      const existing = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      if (existing) {
        await sql.run(
          `UPDATE users SET first_name = ?, role = ?, updated_at = ? WHERE id = ?`,
          [firstName || existing.first_name, safeRole, ts, existing.id],
        );
      } else {
        await sql.run(
          `INSERT INTO users (platform, platform_user_id, username, first_name, phone, role, created_at, updated_at)
           VALUES (?, ?, '', ?, '', ?, ?, ?)`,
          [normPlatform, normId, firstName || 'Сотрудник', safeRole, ts, ts],
        );
      }
      const row = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return mapUserRow(row);
    },

    async revokeStaffAccess({ platform, platformUserId }) {
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId).trim();
      const existing = await sql.get(
        `SELECT username FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      if (isSuperAdminId(adminIds, normPlatform, normId, existing?.username || '')) {
        throw new Error('Cannot revoke access of a superadmin configured in ADMIN_IDS');
      }
      await sql.run(
        `UPDATE users SET role = 'guest', updated_at = ? WHERE platform = ? AND platform_user_id = ?`,
        [nowIso(), normPlatform, normId],
      );
    },

    async getBootstrapCatalog() {
      const menuRows = await sql.all(
        `SELECT * FROM menu_items WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`,
      );
      const addonRows = await sql.all(
        `SELECT * FROM addons WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`,
      );
      const drinkRows = await sql.all(
        `SELECT * FROM drinks WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`,
      );
      const settings = await this.getShopSettings();

      return {
        settings,
        menuItems: menuRows.map(mapMenuItemRow),
        addons: addonRows.map((a) => ({
          id: a.id,
          name: a.name,
          priceRub: Number(a.price_rub),
          inStopList: Boolean(a.in_stop_list),
          sortOrder: Number(a.sort_order),
        })),
        drinks: drinkRows.map((d) => ({
          id: d.id,
          name: d.name,
          subtitle: d.subtitle,
          priceRub: Number(d.price_rub),
          inStopList: Boolean(d.in_stop_list),
          sortOrder: Number(d.sort_order),
        })),
      };
    },

    async toggleStopList({ kind, id, inStopList }) {
      const table = kind === 'addon' ? 'addons' : kind === 'drink' ? 'drinks' : 'menu_items';
      await sql.run(`UPDATE ${table} SET in_stop_list = ? WHERE id = ?`, [inStopList ? 1 : 0, id]);
    },

    async upsertMenuItem(input) {
      const id = input.id || `dish-${Date.now()}`;
      const existing = await sql.get(`SELECT * FROM menu_items WHERE id = ?`, [id]);
      const nutrition =
        input.nutrition ||
        (existing ? JSON.parse(existing.nutrition_json) : { protein: 10, fat: 5, carbs: 13, kcal: 145 });
      const portion =
        input.nutritionPerPortion ||
        (existing
          ? JSON.parse(existing.nutrition_per_portion_json)
          : { protein: 40, fat: 20, carbs: 52, kcal: 580 });
      const removables =
        input.removableIngredients || (existing ? JSON.parse(existing.removable_ingredients_json) : []);

      await sql.run(
        `INSERT INTO menu_items (
          id, name, category, weight_grams, price_rub, description,
          removable_ingredients_json, nutrition_json, nutrition_per_portion_json,
          is_hit, is_spicy, is_hearty, image_key, image_url, in_stop_list, is_active, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name,
          category = excluded.category,
          weight_grams = excluded.weight_grams,
          price_rub = excluded.price_rub,
          description = excluded.description,
          removable_ingredients_json = excluded.removable_ingredients_json,
          nutrition_json = excluded.nutrition_json,
          nutrition_per_portion_json = excluded.nutrition_per_portion_json,
          is_hit = excluded.is_hit,
          is_spicy = excluded.is_spicy,
          is_hearty = excluded.is_hearty,
          image_key = excluded.image_key,
          image_url = excluded.image_url,
          in_stop_list = excluded.in_stop_list,
          is_active = 1,
          sort_order = excluded.sort_order`,
        [
          id,
          input.name,
          input.category || existing?.category || 'classic',
          Number(input.weightGrams),
          Number(input.priceRub),
          input.description || '',
          JSON.stringify(removables),
          JSON.stringify(input.nutrition || nutrition),
          JSON.stringify(input.nutritionPerPortion || portion),
          input.isHit ? 1 : 0,
          input.isSpicy ? 1 : 0,
          input.isHearty ? 1 : 0,
          input.imageKey || existing?.image_key || 'klassika',
          input.imageUrl ?? existing?.image_url ?? null,
          input.inStopList ? 1 : 0,
          Number(input.sortOrder ?? existing?.sort_order ?? 99),
        ],
      );
      return mapMenuItemRow(await sql.get(`SELECT * FROM menu_items WHERE id = ?`, [id]));
    },

    async deleteMenuItem(id) {
      await sql.run(`UPDATE menu_items SET is_active = 0 WHERE id = ?`, [id]);
    },

    async upsertAddon(input) {
      const id = input.id || `addon-${Date.now()}`;
      const existing = await sql.get(`SELECT * FROM addons WHERE id = ?`, [id]);
      await sql.run(
        `INSERT INTO addons (id, name, price_rub, in_stop_list, is_active, sort_order)
         VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name,
           price_rub = excluded.price_rub,
           in_stop_list = excluded.in_stop_list,
           is_active = 1,
           sort_order = excluded.sort_order`,
        [
          id,
          input.name,
          Number(input.priceRub),
          input.inStopList ? 1 : 0,
          Number(input.sortOrder ?? existing?.sort_order ?? 50),
        ],
      );
      return sql.get(`SELECT * FROM addons WHERE id = ?`, [id]);
    },

    async upsertDrink(input) {
      const id = input.id || `drink-${Date.now()}`;
      const existing = await sql.get(`SELECT * FROM drinks WHERE id = ?`, [id]);
      await sql.run(
        `INSERT INTO drinks (id, name, subtitle, price_rub, in_stop_list, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name,
           subtitle = excluded.subtitle,
           price_rub = excluded.price_rub,
           in_stop_list = excluded.in_stop_list,
           is_active = 1,
           sort_order = excluded.sort_order`,
        [
          id,
          input.name,
          input.subtitle || '',
          Number(input.priceRub),
          input.inStopList ? 1 : 0,
          Number(input.sortOrder ?? existing?.sort_order ?? 20),
        ],
      );
      return sql.get(`SELECT * FROM drinks WHERE id = ?`, [id]);
    },

    async listIngredients() {
      return sql.transaction(async (tx) => {
        await ensureCurrentShift(tx);
        const rows = await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`);
        return rows.map(mapIngredientRow);
      });
    },

    async listRecipes() {
      const menuRows = await sql.all(`SELECT * FROM menu_item_recipes ORDER BY menu_item_id, id`);
      const addonRows = await sql.all(`SELECT * FROM addon_recipes ORDER BY addon_id, id`);
      return {
        menuRecipes: menuRows.map((r) => ({
          id: Number(r.id),
          menuItemId: r.menu_item_id,
          ingredientId: r.ingredient_id,
          grams: Number(r.grams),
          exclusionLabel: r.exclusion_label || null,
        })),
        addonRecipes: addonRows.map((r) => ({
          id: Number(r.id),
          addonId: r.addon_id,
          ingredientId: r.ingredient_id,
          grams: Number(r.grams),
        })),
      };
    },

    async saveMenuRecipe(menuItemId, rows) {
      return sql.transaction(async (tx) => {
        await tx.run(`DELETE FROM menu_item_recipes WHERE menu_item_id = ?`, [menuItemId]);
        let totalGrams = 0;
        for (const row of rows) {
          const grams = Math.max(0, Math.round(Number(row.grams)));
          if (grams <= 0) continue;
          totalGrams += grams;
          await tx.run(
            `INSERT INTO menu_item_recipes (menu_item_id, ingredient_id, grams, exclusion_label)
             VALUES (?, ?, ?, ?)`,
            [menuItemId, row.ingredientId, grams, row.exclusionLabel || null],
          );
        }
        const existingDish = await tx.get(`SELECT * FROM menu_items WHERE id = ?`, [menuItemId]);
        if (existingDish && totalGrams > 0) {
          const per100 = JSON.parse(existingDish.nutrition_json || '{}');
          const ratio = totalGrams / 100;
          const updatedPortion = {
            protein: Math.round(Number(per100.protein || 0) * ratio),
            fat: Math.round(Number(per100.fat || 0) * ratio),
            carbs: Math.round(Number(per100.carbs || 0) * ratio),
            kcal: Math.round(Number(per100.kcal || 0) * ratio),
          };
          await tx.run(
            `UPDATE menu_items SET weight_grams = ?, nutrition_per_portion_json = ? WHERE id = ?`,
            [totalGrams, JSON.stringify(updatedPortion), menuItemId],
          );
        }
        const updatedDish = await tx.get(`SELECT * FROM menu_items WHERE id = ?`, [menuItemId]);
        return updatedDish ? mapMenuItemRow(updatedDish) : null;
      });
    },

    async saveAddonRecipe(addonId, rows) {
      return sql.transaction(async (tx) => {
        await tx.run(`DELETE FROM addon_recipes WHERE addon_id = ?`, [addonId]);
        for (const row of rows) {
          const grams = Math.max(0, Math.round(Number(row.grams)));
          if (grams <= 0) continue;
          await tx.run(
            `INSERT INTO addon_recipes (addon_id, ingredient_id, grams) VALUES (?, ?, ?)`,
            [addonId, row.ingredientId, grams],
          );
        }
      });
    },

    async recordIngredientRestock({ ingredientId, gramsDelta, mode = 'add', note = '', actorUserId = null }) {
      const amount = Math.round(Number(gramsDelta));
      if (!Number.isFinite(amount) || amount < 0) {
        throw new Error('Invalid grams amount');
      }

      return sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);

        if (mode === 'set_morning') {
          const newCurrent =
            amount +
            Number(ing.added_today_grams) -
            Number(ing.deducted_today_grams) -
            Number(ing.manual_deducted_grams || 0);
          await tx.run(
            `UPDATE ingredients SET morning_grams = ?, current_grams = ? WHERE id = ?`,
            [amount, newCurrent, ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'morning_set', ?, ?, ?, ?, ?)`,
            [ingredientId, amount, actorUserId, note || 'Утренний остаток', shiftDate, nowIso()],
          );
        } else {
          await tx.run(
            `UPDATE ingredients SET added_today_grams = added_today_grams + ?, current_grams = current_grams + ? WHERE id = ?`,
            [amount, amount, ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'restock', ?, ?, ?, ?, ?)`,
            [ingredientId, amount, actorUserId, note || 'Пополнение в смену', shiftDate, nowIso()],
          );
        }

        const updated = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        return mapIngredientRow(updated);
      });
    },

    async batchOpenShift({ entries = [], actorUserId = null }) {
      return sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const ts = nowIso();
        for (const entry of entries) {
          const amount = Math.round(Number(entry.grams));
          if (!entry.ingredientId || !Number.isFinite(amount) || amount < 0) continue;
          const ing = await tx.get(`SELECT id FROM ingredients WHERE id = ?`, [entry.ingredientId]);
          if (!ing) continue;
          await tx.run(
            `UPDATE ingredients
             SET morning_grams = ?, added_today_grams = 0, deducted_today_grams = 0,
                 manual_deducted_grams = 0, actual_closing_grams = NULL, current_grams = ?
             WHERE id = ?`,
            [amount, amount, entry.ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'shift_open', ?, ?, ?, ?, ?)`,
            [entry.ingredientId, amount, actorUserId, 'Открытие смены', shiftDate, ts],
          );
        }
        const rows = await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`);
        return rows.map(mapIngredientRow);
      });
    },

    async recordIngredientWriteOff({ ingredientId, gramsDelta, reason, actorUserId = null }) {
      const amount = Math.round(Number(gramsDelta));
      const cleanReason = String(reason || '').trim();
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('Укажите положительное количество для списания');
      }
      if (!cleanReason) {
        throw new Error('Укажите причину списания (брак, порча, персонал)');
      }

      return sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);

        await tx.run(
          `UPDATE ingredients
           SET manual_deducted_grams = manual_deducted_grams + ?, current_grams = current_grams - ?
           WHERE id = ?`,
          [amount, amount, ingredientId],
        );
        await tx.run(
          `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
           VALUES (?, 'write_off', ?, ?, ?, ?, ?)`,
          [ingredientId, -amount, actorUserId, cleanReason, shiftDate, nowIso()],
        );
        const updated = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        return mapIngredientRow(updated);
      });
    },

    async updateIngredientThreshold({ ingredientId, warningGrams, targetGrams = null }) {
      const safeWarn = Math.max(0, Math.round(Number(warningGrams)));
      if (!Number.isFinite(safeWarn)) throw new Error('Некорректный порог предупреждения');

      return sql.transaction(async (tx) => {
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);
        const safeTarget =
          targetGrams !== null && Number.isFinite(Number(targetGrams))
            ? Math.max(safeWarn * 2, Math.round(Number(targetGrams)))
            : Math.max(safeWarn * 2, Number(ing.target_grams || 3000));
        await tx.run(
          `UPDATE ingredients SET warning_grams = ?, target_grams = ? WHERE id = ?`,
          [safeWarn, safeTarget, ingredientId],
        );
        return mapIngredientRow(await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]));
      });
    },

    async saveClosingReconciliation({ actuals = [] }) {
      return sql.transaction(async (tx) => {
        await ensureCurrentShift(tx);
        for (const row of actuals) {
          if (!row.ingredientId) continue;
          const val = row.actualGrams === null || row.actualGrams === '' ? null : Math.round(Number(row.actualGrams));
          if (val !== null && (!Number.isFinite(val) || val < 0)) continue;
          await tx.run(
            `UPDATE ingredients SET actual_closing_grams = ? WHERE id = ?`,
            [val, row.ingredientId],
          );
        }
        const rows = await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`);
        return rows.map(mapIngredientRow);
      });
    },

    async getKitchenStockSummary() {
      const ingredients = await this.listIngredients();
      const settings = await this.getShopSettings();
      const lowItems = ingredients.filter((i) => i.currentGrams <= i.warningGrams);
      const criticalItems = ingredients.filter((i) => i.currentGrams <= Math.round(i.warningGrams * 0.5) || i.currentGrams <= 0);
      return {
        ingredients,
        lowItems,
        criticalItems,
        cookCanEditStock: settings.cookCanEditStock,
      };
    },

    async createOrder({
      source,
      platform,
      platformUserId,
      userId = null,
      customerName = '',
      phone = '',
      fulfillment = 'pickup',
      requestedWaitMinutes = 15,
      comment = '',
      items = [],
      allowStopped = false,
    }) {
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error('Order must contain at least one item');
      }

      return sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const ts = nowIso();

        const seqRow = await tx.get(`SELECT value FROM shop_settings WHERE key = 'next_order_number'`);
        const orderNumber = Number.parseInt(seqRow?.value || '104', 10) || 104;
        await tx.run(
          `INSERT INTO shop_settings (key, value) VALUES ('next_order_number', ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          [String(orderNumber + 1)],
        );

        let totalPriceRub = 0;
        const resolvedItems = [];

        for (const line of items) {
          const qty = Math.max(1, Math.floor(Number(line.quantity || 1)));
          if (line.kind === 'drink') {
            const drink = await tx.get(`SELECT * FROM drinks WHERE id = ? AND is_active = 1`, [line.itemId]);
            if (!drink) throw new Error(`Напиток не найден: ${line.itemId}`);
            if (!allowStopped && drink.in_stop_list) {
              throw new Error(`Позиция «${drink.name}» временно на стопе`);
            }
            const lineTotal = Number(drink.price_rub) * qty;
            totalPriceRub += lineTotal;
            resolvedItems.push({
              kind: 'drink',
              itemId: drink.id,
              name: drink.name,
              quantity: qty,
              unitPriceRub: Number(drink.price_rub),
              lineTotalRub: lineTotal,
              addons: [],
              removedIngredients: [],
            });
            continue;
          }

          const dish = await tx.get(`SELECT * FROM menu_items WHERE id = ? AND is_active = 1`, [line.itemId]);
          if (!dish) throw new Error(`Блюдо не найдено: ${line.itemId}`);
          if (!allowStopped && dish.in_stop_list) {
            throw new Error(`Блюдо «${dish.name}» временно на стопе`);
          }

          const addonRows = [];
          for (const addonId of line.addonIds || []) {
            const addon = await tx.get(`SELECT * FROM addons WHERE id = ? AND is_active = 1`, [addonId]);
            if (!addon) throw new Error(`Добавка не найдена: ${addonId}`);
            if (!allowStopped && addon.in_stop_list) {
              throw new Error(`Добавка «${addon.name}» временно на стопе`);
            }
            const displayName =
              dish.id === 'lyubo-kazachya' && addon.id === 'double-meat'
                ? 'Доп. порция мяса'
                : addon.name;
            addonRows.push({
              id: addon.id,
              name: displayName,
              priceRub: Number(addon.price_rub),
            });
          }

          const addonsSum = addonRows.reduce((sum, a) => sum + a.priceRub, 0);
          const unitPriceRub = Number(dish.price_rub) + addonsSum;
          const lineTotal = unitPriceRub * qty;
          totalPriceRub += lineTotal;

          resolvedItems.push({
            kind: 'shawarma',
            itemId: dish.id,
            name: dish.name,
            quantity: qty,
            unitPriceRub,
            lineTotalRub: lineTotal,
            addons: addonRows,
            removedIngredients: Array.isArray(line.removedIngredients) ? line.removedIngredients : [],
          });
        }

        const safeWait = [15, 30, 45].includes(Number(requestedWaitMinutes))
          ? Number(requestedWaitMinutes)
          : 15;
        const estimatedReadyAt = new Date(Date.now() + safeWait * 60_000).toISOString();

        const inserted = await tx.run(
          `INSERT INTO orders (
            order_number, source, status, user_id, platform, platform_user_id,
            customer_name, phone, fulfillment, requested_wait_minutes, extra_delay_minutes,
            estimated_ready_at, comment, total_price_rub, items_json, inventory_deducted,
            staff_notifications_json, shift_date, created_at
          ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, '[]', ?, ?)
          ${sql.dialect === 'postgres' ? 'RETURNING id' : ''}`,
          [
            orderNumber,
            source,
            userId,
            platform,
            String(platformUserId),
            customerName || '',
            phone || '',
            fulfillment === 'dine_in' ? 'dine_in' : 'pickup',
            safeWait,
            estimatedReadyAt,
            comment || '',
            totalPriceRub,
            JSON.stringify(resolvedItems),
            shiftDate,
            ts,
          ],
        );

        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [inserted.lastInsertRowid]);
        return mapOrderRow(row);
      });
    },

    async getOrderById(orderId) {
      const row = await sql.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
      return row ? mapOrderRow(row) : null;
    },

    async listOrders({ status = 'all', source = 'all', dateFrom = null, dateTo = null, limit = 150 } = {}) {
      const conditions = [];
      const params = [];

      if (status === 'active') {
        conditions.push(`status IN ('pending', 'preparing')`);
      } else if (status && status !== 'all') {
        conditions.push(`status = ?`);
        params.push(status);
      }

      if (source && source !== 'all') {
        conditions.push(`source = ?`);
        params.push(source);
      }
      if (dateFrom) {
        conditions.push(`shift_date >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        conditions.push(`shift_date <= ?`);
        params.push(dateTo);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(Number(limit));
      const rows = await sql.all(
        `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ?`,
        params,
      );
      return rows.map(mapOrderRow);
    },

    async listOrdersForUser({ platform, platformUserId }) {
      const rows = await sql.all(
        `SELECT * FROM orders WHERE platform = ? AND platform_user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30`,
        [String(platform).toLowerCase(), String(platformUserId)],
      );
      return rows.map(mapOrderRow);
    },

    async acceptOrder(orderId) {
      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) throw new Error('Order not found');
        if (row.status === 'cancelled' || row.status === 'ready') {
          return mapOrderRow(row);
        }
        const totalWait = Number(row.requested_wait_minutes) + Number(row.extra_delay_minutes);
        const estimatedReadyAt = new Date(Date.now() + totalWait * 60_000).toISOString();
        const acceptedAt = row.accepted_at || nowIso();

        await tx.run(
          `UPDATE orders SET status = 'preparing', accepted_at = ?, estimated_ready_at = ? WHERE id = ?`,
          [acceptedAt, estimatedReadyAt, orderId],
        );
        return mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
      });
    },

    async delayOrder(orderId, extraMinutes = 15) {
      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) throw new Error('Order not found');
        if (row.status === 'cancelled' || row.status === 'ready') {
          return mapOrderRow(row);
        }

        const baseTime = row.estimated_ready_at ? new Date(row.estimated_ready_at).getTime() : Date.now();
        const shiftedTime = new Date(Math.max(baseTime, Date.now()) + extraMinutes * 60_000).toISOString();
        await tx.run(
          `UPDATE orders SET extra_delay_minutes = extra_delay_minutes + ?, estimated_ready_at = ? WHERE id = ?`,
          [extraMinutes, shiftedTime, orderId],
        );
        return mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
      });
    },

    async markOrderReady(orderId) {
      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) throw new Error('Order not found');
        if (row.status === 'cancelled') {
          return { order: mapOrderRow(row), inventoryDeductedNow: false, deductedByIngredient: {} };
        }

        const shiftDate = await ensureCurrentShift(tx);
        const ts = nowIso();
        let inventoryDeductedNow = false;
        const deductedByIngredient = {};

        if (!row.inventory_deducted) {
          const items = JSON.parse(row.items_json);
          for (const line of items) {
            if (line.kind !== 'shawarma') continue;
            const qty = Math.max(1, Math.floor(Number(line.quantity || 1)));
            const removedSet = new Set((line.removedIngredients || []).map(normalizeLabel));

            const menuRecRows = await tx.all(
              `SELECT ingredient_id, grams, exclusion_label FROM menu_item_recipes WHERE menu_item_id = ?`,
              [line.itemId],
            );
            for (const rec of menuRecRows) {
              if (rec.exclusion_label && removedSet.has(normalizeLabel(rec.exclusion_label))) {
                continue;
              }
              const delta = Number(rec.grams) * qty;
              deductedByIngredient[rec.ingredient_id] =
                (deductedByIngredient[rec.ingredient_id] || 0) + delta;
            }

            for (const addon of line.addons || []) {
              const addonRecRows = await tx.all(
                `SELECT ingredient_id, grams FROM addon_recipes WHERE addon_id = ?`,
                [addon.id],
              );
              for (const rec of addonRecRows) {
                const delta = Number(rec.grams) * qty;
                deductedByIngredient[rec.ingredient_id] =
                  (deductedByIngredient[rec.ingredient_id] || 0) + delta;
              }
            }
          }

          for (const [ingredientId, gramsUsed] of Object.entries(deductedByIngredient)) {
            if (gramsUsed <= 0) continue;
            await tx.run(
              `UPDATE ingredients
               SET deducted_today_grams = deducted_today_grams + ?, current_grams = current_grams - ?
               WHERE id = ?`,
              [gramsUsed, gramsUsed, ingredientId],
            );
            await tx.run(
              `INSERT INTO inventory_movements (
                ingredient_id, movement_type, grams_delta, order_id, note, shift_date, created_at
              ) VALUES (?, 'order_deduction', ?, ?, ?, ?, ?)`,
              [ingredientId, -gramsUsed, orderId, `Заказ #${row.order_number}`, shiftDate, ts],
            );
          }

          inventoryDeductedNow = true;
        }

        await tx.run(
          `UPDATE orders
           SET status = 'ready', ready_at = COALESCE(ready_at, ?), inventory_deducted = 1
           WHERE id = ?`,
          [ts, orderId],
        );

        const updated = mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
        return { order: updated, inventoryDeductedNow, deductedByIngredient };
      });
    },

    async cancelOrder(orderId) {
      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) throw new Error('Order not found');
        if (row.status === 'ready') {
          throw new Error('Cannot cancel an already completed order');
        }
        await tx.run(
          `UPDATE orders SET status = 'cancelled', cancelled_at = COALESCE(cancelled_at, ?) WHERE id = ?`,
          [nowIso(), orderId],
        );
        return mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
      });
    },

    async saveOrderStaffNotifications(orderId, notifications) {
      await sql.run(`UPDATE orders SET staff_notifications_json = ? WHERE id = ?`, [
        JSON.stringify(notifications),
        orderId,
      ]);
    },

    async getEveningReport({ dateFrom = null, dateTo = null } = {}) {
      const targetDate = dateFrom || todayStr();
      const endDate = dateTo || targetDate;

      const ingredients = await this.listIngredients();
      const settings = await this.getShopSettings();
      const rows = await sql.all(
        `SELECT source, status, total_price_rub, items_json
         FROM orders
         WHERE shift_date >= ? AND shift_date <= ? AND status <> 'cancelled'`,
        [targetDate, endDate],
      );

      let totalRevenueRub = 0;
      let onlineRevenueRub = 0;
      let windowRevenueRub = 0;
      let onlineCount = 0;
      let windowCount = 0;
      const soldMap = new Map();

      for (const row of rows) {
        const price = Number(row.total_price_rub);
        totalRevenueRub += price;
        const isWindow = row.source === 'window';
        if (isWindow) {
          windowRevenueRub += price;
          windowCount += 1;
        } else {
          onlineRevenueRub += price;
          onlineCount += 1;
        }

        const parsedItems = JSON.parse(row.items_json || '[]');
        for (const line of parsedItems) {
          const key = `${line.kind || 'shawarma'}:${line.itemId}`;
          const prev = soldMap.get(key) || {
            itemId: line.itemId,
            kind: line.kind || 'shawarma',
            name: line.name,
            totalQty: 0,
            onlineQty: 0,
            windowQty: 0,
            revenueRub: 0,
          };
          const qty = Math.max(1, Number(line.quantity || 1));
          prev.totalQty += qty;
          if (isWindow) prev.windowQty += qty;
          else prev.onlineQty += qty;
          prev.revenueRub += Number(line.lineTotalRub || 0);
          soldMap.set(key, prev);
        }
      }

      const soldByMenuItem = [...soldMap.values()].sort((a, b) => b.totalQty - a.totalQty);
      const recentMovements = await sql.all(
        `SELECT m.*, i.name AS ingredient_name
         FROM inventory_movements m
         LEFT JOIN ingredients i ON i.id = m.ingredient_id
         WHERE m.shift_date >= ? AND m.shift_date <= ? AND m.movement_type IN ('write_off', 'restock', 'shift_open')
         ORDER BY m.id DESC
         LIMIT 30`,
        [targetDate, endDate],
      );

      const ordersCount = onlineCount + windowCount;
      const averageCheckRub = ordersCount > 0 ? Math.round(totalRevenueRub / ordersCount) : 0;

      const discrepancies = ingredients.filter(
        (i) => i.discrepancyGrams !== null && i.discrepancyGrams !== 0,
      );
      const summaryLines = [
        `Любо-Шаурма • Отчёт за смену ${targetDate}${endDate !== targetDate ? ` – ${endDate}` : ''}`,
        `Выручка: ${totalRevenueRub} ₽ (заказов: ${ordersCount}, ср. чек: ${averageCheckRub} ₽)`,
        `Онлайн: ${onlineRevenueRub} ₽ (${onlineCount} зак.) · Окно: ${windowRevenueRub} ₽ (${windowCount} зак.)`,
        '',
        'Продано по позициям:',
        ...(soldByMenuItem.length > 0
          ? soldByMenuItem.map(
              (s) => `• ${s.name}: ${s.totalQty} шт (онлайн ${s.onlineQty} / окно ${s.windowQty}) — ${s.revenueRub} ₽`,
            )
          : ['• Продаж нет']),
        '',
        'Расхождения на закрытии:',
        ...(discrepancies.length > 0
          ? discrepancies.map(
              (d) =>
                `• ${d.name}: ${d.discrepancyGrams > 0 ? `+${d.discrepancyGrams}` : d.discrepancyGrams} г (план ${d.expectedGrams} г / факт ${d.actualClosingGrams} г)`,
            )
          : ['• Без расхождений / сверка не заполнялась']),
      ];

      return {
        shiftDate: targetDate,
        endDate,
        cookCanEditStock: settings.cookCanEditStock,
        ingredients,
        soldByMenuItem,
        recentMovements: recentMovements.map((m) => ({
          id: Number(m.id),
          ingredientId: m.ingredient_id,
          ingredientName: m.ingredient_name || m.ingredient_id,
          movementType: m.movement_type,
          gramsDelta: Number(m.grams_delta),
          note: m.note || '',
          createdAt: m.created_at,
        })),
        summaryText: summaryLines.join('\n'),
        revenue: {
          totalRevenueRub,
          onlineRevenueRub,
          windowRevenueRub,
          ordersCount,
          onlineCount,
          windowCount,
          averageCheckRub,
        },
      };
    },

    async close() {
      await sql.close();
    },
  };
}
