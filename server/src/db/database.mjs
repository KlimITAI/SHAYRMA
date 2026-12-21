import crypto from 'node:crypto';
import { isSuperAdminId } from '../config/env.mjs';
import { getShopDateString, getZonedParts } from '../services/shopSchedule.mjs';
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

function roundGrams(value) {
  return Math.round(Number(value || 0));
}

function normalizePaymentMethod(method) {
  const raw = String(method || 'cash').trim().toLowerCase();
  if (raw === 'transfer' || raw === 'card' || raw === 'cash') {
    return raw;
  }
  return 'cash';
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
  const morningGrams = roundGrams(row.morning_grams);
  const addedTodayGrams = roundGrams(row.added_today_grams);
  const deductedTodayGrams = roundGrams(row.deducted_today_grams);
  const manualDeductedTodayGrams = roundGrams(row.manual_deducted_grams || 0);
  const currentGrams = roundGrams(row.current_grams);
  const warningGrams = roundGrams(row.warning_grams || 500);
  const targetGrams = Math.max(warningGrams * 2, roundGrams(row.target_grams || 3000));
  const costPriceRubPerKg = Math.max(0, Math.round(Number(row.cost_price_rub_per_kg || 0)));
  const actualClosingGrams =
    row.actual_closing_grams === null || row.actual_closing_grams === undefined
      ? null
      : roundGrams(row.actual_closing_grams);
  const expectedGrams = roundGrams(morningGrams + addedTodayGrams - deductedTodayGrams - manualDeductedTodayGrams);
  const discrepancyGrams = actualClosingGrams !== null ? roundGrams(actualClosingGrams - expectedGrams) : null;
  const discrepancyCostRub =
    discrepancyGrams !== null && costPriceRubPerKg > 0
      ? Math.round(((discrepancyGrams / 1000) * costPriceRubPerKg) * 100) / 100
      : null;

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
    costPriceRubPerKg,
    lowAlertActive: Boolean(row.low_alert_active),
    actualClosingGrams,
    discrepancyGrams,
    discrepancyCostRub,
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
    customerUsername: row.customer_username || '',
    phone: row.phone || '',
    fulfillment: row.fulfillment,
    paymentMethod: normalizePaymentMethod(row.payment_method),
    requestedWaitMinutes: Number(row.requested_wait_minutes),
    extraDelayMinutes: Number(row.extra_delay_minutes),
    estimatedReadyAt: row.estimated_ready_at || null,
    comment: row.comment || '',
    totalPriceRub: Number(row.total_price_rub),
    costTotalKopeks: Number(row.cost_total_kopeks || 0),
    idempotencyKey: row.idempotency_key || null,
    shiftId: row.shift_id === null || row.shift_id === undefined ? null : Number(row.shift_id),
    cancelStockAction: row.cancel_stock_action || null,
    cancelReason: row.cancel_reason || '',
    items: JSON.parse(row.items_json),
    inventoryDeducted: Boolean(row.inventory_deducted),
    staffNotifications: row.staff_notifications_json ? JSON.parse(row.staff_notifications_json) : [],
    shiftDate: row.shift_date,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at || null,
    readyAt: row.ready_at || null,
    issuedAt: row.issued_at || null,
    autoClosed: Boolean(row.auto_closed),
    pendingAlertSentAt: row.pending_alert_sent_at || null,
    cancelledAt: row.cancelled_at || null,
    ...(row.customer_is_blocked !== undefined
      ? {
          customerIsBlocked: Boolean(row.customer_is_blocked),
          customerBlockedReason: row.customer_blocked_reason || '',
        }
      : {}),
  };
}

export async function createDatabase({
  databaseUrl,
  adminIds,
  shopConfig,
  blackBox = null,
  nowFn = () => new Date(),
}) {
  const sql = await openSqlAdapter(databaseUrl);
  const nowIso = () => nowFn().toISOString();
  const todayStr = (d = nowFn()) => getShopDateString(d, shopConfig.timezone);

  async function capturePreMigrationSnapshotIfExisting() {
    if (!blackBox) return;
    try {
      const tableExists =
        sql.dialect === 'postgres'
          ? await sql.get(`SELECT to_regclass('public.ingredients') AS tbl`)
          : await sql.get(`SELECT name AS tbl FROM sqlite_master WHERE type='table' AND name='ingredients'`);
      if (!tableExists?.tbl) return;
      const rows = await sql.all(`SELECT * FROM ingredients ORDER BY name ASC`);
      if (rows.length > 0) {
        blackBox.captureSnapshot({
          reason: 'pre_migration',
          ingredients: rows.map(mapIngredientRow),
        });
      }
    } catch {
      // Never block DB bootstrap on pre-migration snapshot check
    }
  }

  async function initSchemaAndSeed() {
    for (const stmt of buildSchemaStatements(sql.dialect)) {
      await sql.exec(stmt);
    }
    // Capture a pre-migration stock snapshot only when schema columns are actually being migrated.
    await ensureSchemaMigrations(sql, { beforeMigrate: capturePreMigrationSnapshotIfExisting });

    const defaultSettings = {
      wait_minutes: '15',
      next_order_number: '104',
      cook_can_edit_stock: '0',
      online_orders_paused_until: '',
      pause_reason: '',
      large_order_threshold_rub: '3000',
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
        [roundGrams(row.current_grams), shiftDate, row.id],
      );
    }
    await tx.run(
      `INSERT INTO shifts (shift_date, status, opened_at)
       VALUES (?, 'open', ?)
       ON CONFLICT (shift_date) DO NOTHING`,
      [shiftDate, nowIso()],
    );
    return shiftDate;
  }

  async function getActiveShiftRow(tx = sql) {
    const shiftDate = todayStr();
    return tx.get(`SELECT * FROM shifts WHERE shift_date = ?`, [shiftDate]);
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
      linkedTelegramId: row.linked_telegram_id || '',
      linkedMaxId: row.linked_max_id || '',
      username: row.username || '',
      firstName: row.first_name,
      savedName: row.saved_name || row.first_name || '',
      phone: row.phone || '',
      role,
      isBlocked: Boolean(row.is_blocked),
      blockedReason: row.blocked_reason || '',
      blockedAt: row.blocked_at || null,
      isEnvSuperAdmin: isSuperAdminId(adminIds, row.platform, row.platform_user_id, row.username || ''),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async function setShopSettingValue(exec, key, value) {
    await exec.run(
      `INSERT INTO shop_settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [key, String(value ?? '')],
    );
  }

  function computeOnlinePauseState(map, now = nowFn()) {
    const rawUntil = String(map.online_orders_paused_until || '').trim();
    const pauseReason = String(map.pause_reason || '').trim();
    if (!rawUntil) {
      return {
        onlinePaused: false,
        onlinePausedUntil: null,
        onlinePausedUntilLocal: null,
        onlinePausedIndefinite: false,
        pauseReason: '',
      };
    }
    if (rawUntil === 'manual') {
      return {
        onlinePaused: true,
        onlinePausedUntil: null,
        onlinePausedUntilLocal: null,
        onlinePausedIndefinite: true,
        pauseReason,
      };
    }
    const parsedMs = Date.parse(rawUntil);
    if (Number.isFinite(parsedMs) && parsedMs > now.getTime()) {
      const parts = getZonedParts(new Date(parsedMs), shopConfig.timezone);
      const hhmm = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
      return {
        onlinePaused: true,
        onlinePausedUntil: rawUntil,
        onlinePausedUntilLocal: hhmm,
        onlinePausedIndefinite: false,
        pauseReason,
      };
    }
    return {
      onlinePaused: false,
      onlinePausedUntil: null,
      onlinePausedUntilLocal: null,
      onlinePausedIndefinite: false,
      pauseReason: '',
    };
  }

  function recordBlackBoxMutation({
    actor = 'system',
    reason = 'stock_change',
    orderId = null,
    shiftId = null,
    shiftDate = null,
    ingredientId,
    deltaGrams,
    balanceBefore,
    balanceAfter,
    immediateReason = null,
  }) {
    if (!blackBox) return;
    blackBox.appendJournalEntry({
      actor,
      reason,
      orderId,
      shiftId,
      shiftDate,
      ingredientId,
      deltaGrams,
      balanceBefore,
      balanceAfter,
    });
    const fetchState = async () => {
      const [ingredients, lastOrd, shiftRow] = await Promise.all([
        sql.all(`SELECT * FROM ingredients ORDER BY name ASC`),
        sql.get(`SELECT id FROM orders ORDER BY id DESC LIMIT 1`),
        getActiveShiftRow(sql),
      ]);
      return {
        ingredients: ingredients.map(mapIngredientRow),
        lastOrderId: lastOrd ? Number(lastOrd.id) : null,
        shiftId: shiftRow ? Number(shiftRow.id) : null,
        shiftDate: shiftRow?.shift_date || todayStr(),
      };
    };

    if (immediateReason) {
      void fetchState()
        .then((state) => blackBox.captureSnapshot({ reason: immediateReason, ...state }))
        .catch((err) => blackBox.logError('captureSnapshot', err));
    } else {
      blackBox.scheduleDebouncedSnapshot(fetchState, { shiftDate: shiftDate || todayStr() });
    }
  }

  return {
    dialect: sql.dialect,

    async getShopSettings(now = nowFn()) {
      const rows = await sql.all(`SELECT key, value FROM shop_settings`);
      const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      const parsedWait = Number.parseInt(map.wait_minutes || '15', 10);
      const parsedThreshold = Number.parseInt(map.large_order_threshold_rub || '3000', 10);
      const pauseState = computeOnlinePauseState(map, now);
      return {
        serverNow: (now instanceof Date ? now : nowFn()).toISOString(),
        waitMinutes: parsedWait === 30 || parsedWait === 45 ? parsedWait : 15,
        openHour: shopConfig.openHour,
        closeHour: shopConfig.closeHour,
        cutoffMinutes: shopConfig.cutoffMinutes,
        timezone: shopConfig.timezone,
        cookCanEditStock: map.cook_can_edit_stock === '1',
        largeOrderThresholdRub: Number.isFinite(parsedThreshold) && parsedThreshold >= 0 ? parsedThreshold : 3000,
        ...pauseState,
        spotAddressShort: map.spot_address_short || 'г. Осинники, ул. Ленина, 106/2',
        spotPickupHint: map.spot_pickup_hint || 'ул. Ленина, 106/2, Осинники',
      };
    },

    async getOnlinePauseFastState(now = nowFn()) {
      const rows = await sql.all(
        `SELECT key, value FROM shop_settings WHERE key IN ('online_orders_paused_until', 'pause_reason')`,
      );
      const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      return computeOnlinePauseState(map, now);
    },

    async setOnlinePause({ minutes = null, indefinite = false, active = true, reason = '', now = nowFn() } = {}) {
      const cleanReason = String(reason || '').trim().slice(0, 160);
      if (!active || (!indefinite && (!minutes || Number(minutes) <= 0))) {
        await setShopSettingValue(sql, 'online_orders_paused_until', '');
        await setShopSettingValue(sql, 'pause_reason', '');
      } else if (indefinite) {
        await setShopSettingValue(sql, 'online_orders_paused_until', 'manual');
        await setShopSettingValue(sql, 'pause_reason', cleanReason);
      } else {
        const safeMins = Math.max(1, Math.min(720, Math.round(Number(minutes))));
        const untilIso = new Date(now.getTime() + safeMins * 60_000).toISOString();
        await setShopSettingValue(sql, 'online_orders_paused_until', untilIso);
        await setShopSettingValue(sql, 'pause_reason', cleanReason);
      }
      return this.getShopSettings(now);
    },

    async clearExpiredOnlinePause(now = nowFn()) {
      const row = await sql.get(`SELECT value FROM shop_settings WHERE key = 'online_orders_paused_until'`);
      const raw = String(row?.value || '').trim();
      if (!raw || raw === 'manual') return { cleared: false };
      const parsedMs = Date.parse(raw);
      if (Number.isFinite(parsedMs) && parsedMs <= now.getTime()) {
        await setShopSettingValue(sql, 'online_orders_paused_until', '');
        await setShopSettingValue(sql, 'pause_reason', '');
        const settings = await this.getShopSettings(now);
        return { cleared: true, settings };
      }
      return { cleared: false };
    },

    async setLargeOrderThreshold(rub) {
      const parsed = Math.round(Number(rub));
      const safe = Number.isFinite(parsed) && parsed >= 0 && parsed <= 100_000 ? parsed : 3000;
      await setShopSettingValue(sql, 'large_order_threshold_rub', String(safe));
      return safe;
    },

    async setCookCanEditStock(enabled) {
      await setShopSettingValue(sql, 'cook_can_edit_stock', enabled ? '1' : '0');
      return Boolean(enabled);
    },

    async setGlobalWaitMinutes(minutes) {
      const safe = [15, 30, 45].includes(Number(minutes)) ? Number(minutes) : 15;
      await setShopSettingValue(sql, 'wait_minutes', String(safe));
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
      let linkedStaffRow = null;
      if (normPlatform === 'telegram' || normPlatform === 'max') {
        const linkCol = normPlatform === 'telegram' ? 'linked_telegram_id' : 'linked_max_id';
        linkedStaffRow = await sql.get(
          `SELECT * FROM users WHERE ${linkCol} = ? AND role IN ('cook', 'admin') ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
          [normId],
        );
      }

      const resolvedUsername = username || existing?.username || '';
      let resolvedRole = isSuperAdminId(adminIds, normPlatform, normId, resolvedUsername)
        ? 'admin'
        : existing?.role || 'guest';
      if (resolvedRole === 'guest' && linkedStaffRow) {
        resolvedRole = linkedStaffRow.role === 'admin' ? 'admin' : 'cook';
      }

      const nextLinkedTg =
        existing?.linked_telegram_id ||
        (normPlatform === 'max' && linkedStaffRow?.platform === 'telegram'
          ? linkedStaffRow.platform_user_id
          : '');
      const nextLinkedMax =
        existing?.linked_max_id ||
        (normPlatform === 'telegram' && linkedStaffRow?.platform === 'max'
          ? linkedStaffRow.platform_user_id
          : '');

      if (existing) {
        await sql.run(
          `UPDATE users
           SET first_name = ?, username = ?, phone = COALESCE(NULLIF(?, ''), phone), role = ?, linked_telegram_id = ?, linked_max_id = ?, updated_at = ?
           WHERE id = ?`,
          [
            firstName || existing.first_name,
            username || existing.username || '',
            phone,
            resolvedRole,
            nextLinkedTg,
            nextLinkedMax,
            ts,
            existing.id,
          ],
        );
      } else {
        await sql.run(
          `INSERT INTO users (platform, platform_user_id, linked_telegram_id, linked_max_id, username, first_name, phone, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            normPlatform,
            normId,
            nextLinkedTg,
            nextLinkedMax,
            username || '',
            firstName || 'Гость',
            phone || '',
            resolvedRole,
            ts,
            ts,
          ],
        );
      }

      const row = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return mapUserRow(row);
    },

    async listCustomers({ search = '', blockedOnly = false, limit = 100, offset = 0 } = {}) {
      const conditions = [`u.platform != 'window'`];
      const params = [];
      if (blockedOnly) {
        conditions.push(`u.is_blocked = 1`);
      }
      const cleanSearch = String(search || '').trim().toLowerCase();
      if (cleanSearch) {
        conditions.push(
          `(LOWER(COALESCE(u.saved_name, '')) LIKE ? OR LOWER(COALESCE(u.first_name, '')) LIKE ? OR LOWER(COALESCE(u.username, '')) LIKE ? OR COALESCE(u.phone, '') LIKE ? OR LOWER(u.platform_user_id) LIKE ?)`,
        );
        const pat = `%${cleanSearch}%`;
        params.push(pat, pat, pat, pat, pat);
      }
      const whereClause = `WHERE ${conditions.join(' AND ')}`;
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
      const safeOffset = Math.max(0, Number(offset) || 0);
      const rows = await sql.all(
        `SELECT
           u.*,
           COUNT(o.id) AS orders_count,
           COALESCE(SUM(CASE WHEN o.status != 'cancelled' THEN o.total_price_rub ELSE 0 END), 0) AS total_spent_rub,
           MAX(o.created_at) AS last_order_at
         FROM users u
         LEFT JOIN orders o
           ON o.platform = u.platform AND o.platform_user_id = u.platform_user_id AND o.source != 'window'
         ${whereClause}
         GROUP BY u.id
         ORDER BY u.is_blocked DESC, COALESCE(MAX(o.created_at), u.updated_at) DESC
         LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset],
      );
      return rows.map((row) => ({
        ...mapUserRow(row),
        ordersCount: Number(row.orders_count || 0),
        totalSpentRub: Math.round(Number(row.total_spent_rub || 0)),
        lastOrderAt: row.last_order_at || null,
      }));
    },

    async setCustomerBlocked({ platform, platformUserId, blocked, reason = '' }) {
      const normPlatform = String(platform || '').toLowerCase();
      const normId = String(platformUserId || '').trim();
      if (!normPlatform || !normId) {
        const err = new Error('Укажите платформу и ID клиента');
        err.statusCode = 400;
        throw err;
      }
      const existing = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      if (isSuperAdminId(adminIds, normPlatform, normId, existing?.username || '')) {
        const err = new Error('Нельзя заблокировать суперадмина из ADMIN_IDS');
        err.statusCode = 403;
        throw err;
      }
      const ts = nowIso();
      const cleanReason = blocked ? String(reason || '').trim().slice(0, 200) : '';
      if (existing) {
        await sql.run(
          `UPDATE users
           SET is_blocked = ?, blocked_reason = ?, blocked_at = ?, updated_at = ?
           WHERE id = ?`,
          [blocked ? 1 : 0, cleanReason, blocked ? ts : null, ts, existing.id],
        );
      } else {
        await sql.run(
          `INSERT INTO users (platform, platform_user_id, username, first_name, phone, role, is_blocked, blocked_reason, blocked_at, created_at, updated_at)
           VALUES (?, ?, '', 'Клиент', '', 'guest', ?, ?, ?, ?, ?)`,
          [normPlatform, normId, blocked ? 1 : 0, cleanReason, blocked ? ts : null, ts, ts],
        );
      }
      const updated = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return mapUserRow(updated);
    },

    async getUserById(userId) {
      const row = await sql.get(`SELECT * FROM users WHERE id = ?`, [userId]);
      return row ? mapUserRow(row) : null;
    },

    async getUserByPlatformId(platform, platformUserId) {
      const normPlatform = String(platform || '').trim().toLowerCase();
      const normId = String(platformUserId || '').trim();
      if (!normPlatform || !normId) return null;
      const row = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return row ? mapUserRow(row) : null;
    },

    async createAuthChallenge({ platform = '', now = nowFn() } = {}) {
      const nowMs = now.getTime();
      const ts = now.toISOString();
      const expiresAt = new Date(nowMs + 15 * 60_000).toISOString();
      const challengeId = crypto.randomBytes(8).toString('hex');
      await sql.run(`DELETE FROM auth_challenges WHERE expires_at < ?`, [ts]);
      await sql.run(
        `INSERT INTO auth_challenges (challenge_id, platform, failed_attempts, blocked_until, expires_at, created_at)
         VALUES (?, ?, 0, NULL, ?, ?)`,
        [challengeId, String(platform || '').toLowerCase(), expiresAt, ts],
      );
      return { challengeId, expiresAt };
    },

    async issueLoginCode({
      platform,
      platformUserId,
      username = '',
      firstName = '',
      challengeId = null,
      now = nowFn(),
    }) {
      const normPlatform = String(platform || '').trim().toLowerCase();
      const normId = String(platformUserId || '').trim();
      if ((normPlatform !== 'telegram' && normPlatform !== 'max') || !normId) {
        return { ok: false, error: 'Неверная платформа или ID пользователя' };
      }

      const nowMs = now.getTime();
      const ts = now.toISOString();
      const cleanChallengeId = String(challengeId || '').trim().slice(0, 64) || null;
      const expiresAt = new Date(nowMs + 5 * 60_000).toISOString();

      return sql.transaction(async (tx) => {
        const latest = await tx.get(
          `SELECT id, created_at FROM auth_codes
           WHERE platform = ? AND platform_user_id = ?
           ORDER BY created_at DESC, id DESC LIMIT 1`,
          [normPlatform, normId],
        );
        if (latest) {
          const elapsedMs = nowMs - Date.parse(latest.created_at);
          if (Number.isFinite(elapsedMs) && elapsedMs < 30_000) {
            const retryAfterSeconds = Math.max(1, Math.ceil((30_000 - elapsedMs) / 1000));
            return {
              ok: false,
              retryAfterSeconds,
              error: `Запрашивать новый код можно не чаще 1 раза в 30 секунд. Подождите ещё ${retryAfterSeconds} сек.`,
            };
          }
        }

        // Check cooldown before invalidating old codes so a rate-limited request preserves the active code.
        await tx.run(
          `UPDATE auth_codes
           SET invalidated_at = ?
           WHERE platform = ? AND platform_user_id = ? AND used_at IS NULL AND invalidated_at IS NULL`,
          [ts, normPlatform, normId],
        );

        let generatedCode = '';
        for (let attempt = 0; attempt < 25; attempt += 1) {
          const candidate = String(crypto.randomInt(0, 10_000)).padStart(4, '0');
          const conflict = await tx.get(
            `SELECT id FROM auth_codes
             WHERE platform = ? AND code = ? AND used_at IS NULL AND invalidated_at IS NULL AND expires_at > ?`,
            [normPlatform, candidate, ts],
          );
          if (!conflict) {
            generatedCode = candidate;
            break;
          }
        }
        if (!generatedCode) {
          generatedCode = String(crypto.randomInt(0, 10_000)).padStart(4, '0');
        }

        await tx.run(
          `INSERT INTO auth_codes (
            code, challenge_id, platform, platform_user_id, username, first_name,
            attempts, max_attempts, used_at, invalidated_at, expires_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 5, NULL, NULL, ?, ?)`,
          [
            generatedCode,
            cleanChallengeId,
            normPlatform,
            normId,
            String(username || '').trim().slice(0, 80),
            String(firstName || 'Гость').trim().slice(0, 80) || 'Гость',
            expiresAt,
            ts,
          ],
        );

        return {
          ok: true,
          code: generatedCode,
          expiresAt,
          ttlSeconds: 300,
        };
      });
    },

    async verifyAndConsumeLoginCode({
      platform,
      code,
      challengeId = '',
      platformUserId = '',
      now = nowFn(),
    }) {
      const normPlatform = String(platform || '').trim().toLowerCase();
      const cleanCode = String(code || '').replace(/\D/g, '');
      const cleanChallengeId = String(challengeId || '').trim().slice(0, 64);
      const explicitUid = String(platformUserId || '').trim();

      if (normPlatform !== 'telegram' && normPlatform !== 'max') {
        return { ok: false, statusCode: 400, error: 'Выберите платформу Telegram или MAX' };
      }
      if (!/^\d{4}$/.test(cleanCode)) {
        return { ok: false, statusCode: 400, error: 'Введите ровно 4 цифры кода из бота' };
      }

      const nowMs = now.getTime();
      const ts = now.toISOString();

      return sql.transaction(async (tx) => {
        if (cleanChallengeId) {
          const ch = await tx.get(`SELECT * FROM auth_challenges WHERE challenge_id = ?`, [
            cleanChallengeId,
          ]);
          if (ch && Number(ch.failed_attempts || 0) >= 5) {
            await tx.run(
              `UPDATE auth_codes
               SET invalidated_at = ?
               WHERE challenge_id = ? AND used_at IS NULL AND invalidated_at IS NULL`,
              [ts, cleanChallengeId],
            );
            return {
              ok: false,
              statusCode: 429,
              error: 'Исчерпано 5 неверных попыток. Запросите новый код в боте.',
            };
          }
        }

        const matched = explicitUid
          ? await tx.get(
              `SELECT * FROM auth_codes
               WHERE platform = ? AND platform_user_id = ? AND code = ?
                 AND used_at IS NULL AND invalidated_at IS NULL
               ORDER BY id DESC LIMIT 1`,
              [normPlatform, explicitUid, cleanCode],
            )
          : await tx.get(
              `SELECT * FROM auth_codes
               WHERE platform = ? AND code = ?
                 AND used_at IS NULL AND invalidated_at IS NULL
               ORDER BY CASE WHEN ? <> '' AND challenge_id = ? THEN 0 ELSE 1 END, id DESC
               LIMIT 1`,
              [normPlatform, cleanCode, cleanChallengeId, cleanChallengeId],
            );

        if (matched && matched.expires_at > ts && Number(matched.attempts || 0) < Number(matched.max_attempts || 5)) {
          await tx.run(`UPDATE auth_codes SET used_at = ? WHERE id = ?`, [ts, matched.id]);
          await tx.run(
            `UPDATE auth_codes
             SET invalidated_at = ?
             WHERE platform = ? AND platform_user_id = ? AND id <> ?
               AND used_at IS NULL AND invalidated_at IS NULL`,
            [ts, normPlatform, matched.platform_user_id, matched.id],
          );

          const existingUser = await tx.get(
            `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
            [normPlatform, matched.platform_user_id],
          );
          const linkCol = normPlatform === 'telegram' ? 'linked_telegram_id' : 'linked_max_id';
          const linkedStaffRow = await tx.get(
            `SELECT * FROM users WHERE ${linkCol} = ? AND role IN ('cook', 'admin')
             ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`,
            [matched.platform_user_id],
          );
          const resolvedUsername = matched.username || existingUser?.username || '';
          let resolvedRole = isSuperAdminId(adminIds, normPlatform, matched.platform_user_id, resolvedUsername)
            ? 'admin'
            : existingUser?.role || 'guest';
          if (resolvedRole === 'guest' && linkedStaffRow) {
            resolvedRole = linkedStaffRow.role === 'admin' ? 'admin' : 'cook';
          }
          const nextLinkedTg =
            existingUser?.linked_telegram_id ||
            (normPlatform === 'max' && linkedStaffRow?.platform === 'telegram'
              ? linkedStaffRow.platform_user_id
              : '');
          const nextLinkedMax =
            existingUser?.linked_max_id ||
            (normPlatform === 'telegram' && linkedStaffRow?.platform === 'max'
              ? linkedStaffRow.platform_user_id
              : '');

          if (existingUser) {
            await tx.run(
              `UPDATE users
               SET first_name = ?, username = ?, role = ?, linked_telegram_id = ?, linked_max_id = ?, updated_at = ?
               WHERE id = ?`,
              [
                matched.first_name || existingUser.first_name,
                resolvedUsername,
                resolvedRole,
                nextLinkedTg,
                nextLinkedMax,
                ts,
                existingUser.id,
              ],
            );
          } else {
            await tx.run(
              `INSERT INTO users (platform, platform_user_id, linked_telegram_id, linked_max_id, username, first_name, phone, role, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
              [
                normPlatform,
                matched.platform_user_id,
                nextLinkedTg,
                nextLinkedMax,
                resolvedUsername,
                matched.first_name || 'Гость',
                resolvedRole,
                ts,
                ts,
              ],
            );
          }

          const userRow = await tx.get(
            `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
            [normPlatform, matched.platform_user_id],
          );
          return { ok: true, user: mapUserRow(userRow) };
        }

        if (matched && matched.expires_at <= ts) {
          await tx.run(`UPDATE auth_codes SET invalidated_at = ? WHERE id = ?`, [ts, matched.id]);
          return {
            ok: false,
            statusCode: 401,
            expired: true,
            error: 'Срок действия кода (5 минут) истёк. Запросите новый код в боте.',
          };
        }

        let maxAttemptsHit = false;
        let remainingAttempts = 5;

        const targetCodes = explicitUid
          ? await tx.all(
              `SELECT * FROM auth_codes
               WHERE platform = ? AND platform_user_id = ? AND used_at IS NULL AND invalidated_at IS NULL`,
              [normPlatform, explicitUid],
            )
          : cleanChallengeId
            ? await tx.all(
                `SELECT * FROM auth_codes
                 WHERE platform = ? AND challenge_id = ? AND used_at IS NULL AND invalidated_at IS NULL`,
                [normPlatform, cleanChallengeId],
              )
            : [];

        for (const row of targetCodes) {
          const nextAttempts = Number(row.attempts || 0) + 1;
          const cap = Number(row.max_attempts || 5);
          if (nextAttempts >= cap) {
            maxAttemptsHit = true;
            remainingAttempts = 0;
            await tx.run(
              `UPDATE auth_codes SET attempts = ?, invalidated_at = ? WHERE id = ?`,
              [nextAttempts, ts, row.id],
            );
          } else {
            remainingAttempts = Math.min(remainingAttempts, cap - nextAttempts);
            await tx.run(`UPDATE auth_codes SET attempts = ? WHERE id = ?`, [nextAttempts, row.id]);
          }
        }

        if (cleanChallengeId) {
          const ch = await tx.get(`SELECT * FROM auth_challenges WHERE challenge_id = ?`, [cleanChallengeId]);
          const nextChAttempts = Number(ch?.failed_attempts || 0) + 1;
          if (ch) {
            await tx.run(`UPDATE auth_challenges SET failed_attempts = ? WHERE challenge_id = ?`, [
              nextChAttempts,
              cleanChallengeId,
            ]);
          } else {
            await tx.run(
              `INSERT INTO auth_challenges (challenge_id, platform, failed_attempts, blocked_until, expires_at, created_at)
               VALUES (?, ?, ?, NULL, ?, ?)`,
              [cleanChallengeId, normPlatform, nextChAttempts, new Date(nowMs + 15 * 60_000).toISOString(), ts],
            );
          }
          if (nextChAttempts >= 5) {
            maxAttemptsHit = true;
            remainingAttempts = 0;
            await tx.run(
              `UPDATE auth_codes
               SET invalidated_at = ?
               WHERE challenge_id = ? AND used_at IS NULL AND invalidated_at IS NULL`,
              [ts, cleanChallengeId],
            );
          } else {
            remainingAttempts = Math.min(remainingAttempts, 5 - nextChAttempts);
          }
        }

        return {
          ok: false,
          statusCode: maxAttemptsHit ? 429 : 401,
          exhausted: maxAttemptsHit,
          remainingAttempts,
          error: maxAttemptsHit
            ? 'Превышено 5 неверных попыток — код сгорел. Запросите новый код в боте.'
            : targetCodes.length > 0 || cleanChallengeId
              ? `Неверный код. Осталось попыток: ${remainingAttempts}`
              : 'Код не найден, устарел или уже использован. Запросите новый код в боте.',
        };
      });
    },

    async createAuthSession({
      userId,
      platform,
      platformUserId,
      username = '',
      firstName = '',
      ttlSeconds = 30 * 86_400,
      now = nowFn(),
    }) {
      const tokenId = crypto.randomUUID();
      const ts = now.toISOString();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
      await sql.run(
        `INSERT INTO auth_sessions (
          token_id, user_id, platform, platform_user_id, username, first_name,
          expires_at, revoked_at, created_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [
          tokenId,
          Number(userId),
          String(platform || '').toLowerCase(),
          String(platformUserId || ''),
          String(username || '').slice(0, 80),
          String(firstName || 'Гость').slice(0, 80),
          expiresAt,
          ts,
          ts,
        ],
      );
      return { tokenId, expiresAt };
    },

    async getActiveAuthSession(tokenId, now = nowFn()) {
      const cleanId = String(tokenId || '').trim();
      if (!cleanId) return null;
      const row = await sql.get(
        `SELECT s.*, u.id AS u_id, u.platform AS u_platform, u.platform_user_id AS u_platform_user_id,
                u.linked_telegram_id, u.linked_max_id, u.username AS u_username, u.first_name AS u_first_name,
                u.saved_name, u.phone, u.role, u.is_blocked, u.blocked_reason, u.blocked_at,
                u.created_at AS u_created_at, u.updated_at AS u_updated_at
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?`,
        [cleanId, now.toISOString()],
      );
      if (!row) return null;
      return {
        tokenId: row.token_id,
        expiresAt: row.expires_at,
        user: mapUserRow({
          id: row.u_id,
          platform: row.u_platform,
          platform_user_id: row.u_platform_user_id,
          linked_telegram_id: row.linked_telegram_id,
          linked_max_id: row.linked_max_id,
          username: row.u_username,
          first_name: row.u_first_name,
          saved_name: row.saved_name,
          phone: row.phone,
          role: row.role,
          is_blocked: row.is_blocked,
          blocked_reason: row.blocked_reason,
          blocked_at: row.blocked_at,
          created_at: row.u_created_at,
          updated_at: row.u_updated_at,
        }),
      };
    },

    async revokeAuthSession(tokenId, now = nowFn()) {
      const cleanId = String(tokenId || '').trim();
      if (!cleanId) return false;
      const res = await sql.run(
        `UPDATE auth_sessions SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL`,
        [now.toISOString(), cleanId],
      );
      return Number(res?.changes || 0) > 0;
    },

    async listStaffRecipients() {
      const dbStaff = (await sql.all(`SELECT * FROM users WHERE role IN ('cook', 'admin')`)).map(
        mapUserRow,
      );
      const seen = new Set();
      const combined = [];

      const pushRecipient = (platform, platformUserId, baseUser) => {
        const normPlatform = String(platform || '').toLowerCase();
        const cleanId = String(platformUserId || '').trim();
        if ((normPlatform !== 'telegram' && normPlatform !== 'max') || !cleanId || cleanId.startsWith('@')) {
          return;
        }
        const key = `${normPlatform}:${cleanId}`;
        if (seen.has(key)) return;
        seen.add(key);
        combined.push({
          ...baseUser,
          platform: normPlatform,
          platformUserId: cleanId,
        });
      };

      for (const member of dbStaff) {
        pushRecipient(member.platform, member.platformUserId, member);
        if (member.linkedTelegramId) {
          pushRecipient('telegram', member.linkedTelegramId, member);
        }
        if (member.linkedMaxId) {
          pushRecipient('max', member.linkedMaxId, member);
        }
      }

      for (const composite of adminIds) {
        const [platform, platformUserId] = composite.split(':');
        pushRecipient(platform, platformUserId, {
          id: null,
          username: '',
          firstName: 'Суперадмин (.env)',
          phone: '',
          role: 'admin',
          isEnvSuperAdmin: true,
        });
      }
      return combined;
    },

    async listStaffDirectory() {
      const rows = await sql.all(
        `SELECT * FROM users WHERE role IN ('cook', 'admin') ORDER BY updated_at DESC`,
      );
      const dbUsers = rows.map(mapUserRow);
      const seen = new Set();
      for (const u of dbUsers) {
        seen.add(`${u.platform}:${u.platformUserId}`);
        if (u.linkedTelegramId) {
          seen.add(`telegram:${u.linkedTelegramId}`);
        }
        if (u.linkedMaxId) {
          seen.add(`max:${u.linkedMaxId}`);
        }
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

    async upsertStaffMember({
      platform,
      platformUserId,
      firstName,
      role,
      linkedTelegramId = undefined,
      linkedMaxId = undefined,
    }) {
      const safeRole = role === 'admin' ? 'admin' : 'cook';
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId).trim();
      const ts = nowIso();
      const existing = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      const nextLinkedTg =
        linkedTelegramId !== undefined ? String(linkedTelegramId || '').trim() : existing?.linked_telegram_id || '';
      const nextLinkedMax =
        linkedMaxId !== undefined ? String(linkedMaxId || '').trim() : existing?.linked_max_id || '';

      if (existing) {
        await sql.run(
          `UPDATE users
           SET first_name = ?, role = ?, linked_telegram_id = ?, linked_max_id = ?, updated_at = ?
           WHERE id = ?`,
          [firstName || existing.first_name, safeRole, nextLinkedTg, nextLinkedMax, ts, existing.id],
        );
      } else {
        await sql.run(
          `INSERT INTO users (platform, platform_user_id, linked_telegram_id, linked_max_id, username, first_name, phone, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', ?, '', ?, ?, ?)`,
          [normPlatform, normId, nextLinkedTg, nextLinkedMax, firstName || 'Сотрудник', safeRole, ts, ts],
        );
      }
      const row = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return mapUserRow(row);
    },

    async createStaffLinkCode({ actorUserId = null, role = 'cook', targetName = '' } = {}) {
      const safeRole = role === 'admin' ? 'admin' : 'cook';
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += alphabet[crypto.randomInt(0, alphabet.length)];
      }
      const createdAt = nowIso();
      const expiresAt = new Date(nowFn().getTime() + 10 * 60_000).toISOString();
      await sql.run(`DELETE FROM staff_link_codes WHERE expires_at < ? OR used_at IS NOT NULL`, [createdAt]);
      await sql.run(
        `INSERT INTO staff_link_codes (code, target_role, target_name, created_by_user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [code, safeRole, String(targetName || '').trim(), actorUserId, expiresAt, createdAt],
      );
      return { code, role: safeRole, targetName: String(targetName || '').trim(), expiresAt };
    },

    async redeemStaffLinkCode({ code, platform, platformUserId, firstName = '', username = '' }) {
      const cleanCode = String(code || '').trim().toUpperCase();
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId).trim();
      if (!cleanCode || (normPlatform !== 'telegram' && normPlatform !== 'max') || !normId) {
        return { ok: false, error: 'Некорректный формат кода. Используйте: /link КОД' };
      }

      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM staff_link_codes WHERE code = ?`, [cleanCode]);
        if (!row) return { ok: false, error: 'Код привязки не найден или уже устарел' };
        if (row.used_at) return { ok: false, error: 'Этот код привязки уже использован' };
        const ts = nowIso();
        if (row.expires_at < ts) return { ok: false, error: 'Срок действия кода (10 мин) истёк — создайте новый в админке' };

        const targetRole = row.target_role === 'admin' ? 'admin' : 'cook';
        const resolvedName = row.target_name || firstName || 'Сотрудник';

        const existingUser = await tx.get(
          `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
          [normPlatform, normId],
        );
        if (existingUser) {
          await tx.run(
            `UPDATE users SET role = ?, first_name = ?, username = COALESCE(NULLIF(?, ''), username), updated_at = ? WHERE id = ?`,
            [
              isSuperAdminId(adminIds, normPlatform, normId, username || existingUser.username) ? 'admin' : targetRole,
              resolvedName,
              username,
              ts,
              existingUser.id,
            ],
          );
        } else {
          await tx.run(
            `INSERT INTO users (platform, platform_user_id, username, first_name, phone, role, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', ?, ?, ?)`,
            [normPlatform, normId, username || '', resolvedName, targetRole, ts, ts],
          );
        }

        // Cross-link with creator profile when creator generated the code to link their second messenger
        if (row.created_by_user_id) {
          const creator = await tx.get(`SELECT * FROM users WHERE id = ?`, [row.created_by_user_id]);
          if (creator && creator.platform !== normPlatform) {
            const col = normPlatform === 'telegram' ? 'linked_telegram_id' : 'linked_max_id';
            await tx.run(`UPDATE users SET ${col} = ?, updated_at = ? WHERE id = ?`, [normId, ts, creator.id]);
            const backCol = creator.platform === 'telegram' ? 'linked_telegram_id' : 'linked_max_id';
            await tx.run(
              `UPDATE users SET ${backCol} = ? WHERE platform = ? AND platform_user_id = ?`,
              [creator.platform_user_id, normPlatform, normId],
            );
          }
        }

        const boundUser = await tx.get(
          `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
          [normPlatform, normId],
        );
        await tx.run(
          `UPDATE staff_link_codes SET used_at = ?, used_by_platform = ?, used_by_user_id = ? WHERE code = ?`,
          [ts, normPlatform, boundUser?.id || null, cleanCode],
        );
        return { ok: true, user: mapUserRow(boundUser) };
      });
    },

    async revokeStaffAccess({ platform, platformUserId, actorUser = null }) {
      const normPlatform = String(platform).toLowerCase();
      const normId = String(platformUserId).trim();
      const existing = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      if (isSuperAdminId(adminIds, normPlatform, normId, existing?.username || '')) {
        const err = new Error('Cannot revoke access of a superadmin configured in ADMIN_IDS');
        err.statusCode = 403;
        throw err;
      }
      if (
        actorUser &&
        actorUser.platform === normPlatform &&
        String(actorUser.platformUserId) === normId
      ) {
        const err = new Error('Нельзя удалить собственный активный доступ администратора');
        err.statusCode = 400;
        throw err;
      }
      const revokedTs = nowIso();
      await sql.run(
        `UPDATE users SET role = 'guest', linked_telegram_id = '', linked_max_id = '', updated_at = ? WHERE platform = ? AND platform_user_id = ?`,
        [revokedTs, normPlatform, normId],
      );
      if (normPlatform === 'telegram') {
        await sql.run(`UPDATE users SET linked_telegram_id = '', updated_at = ? WHERE linked_telegram_id = ?`, [
          revokedTs,
          normId,
        ]);
      } else if (normPlatform === 'max') {
        await sql.run(`UPDATE users SET linked_max_id = '', updated_at = ? WHERE linked_max_id = ?`, [
          revokedTs,
          normId,
        ]);
      }
      const updated = await sql.get(
        `SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`,
        [normPlatform, normId],
      );
      return updated ? mapUserRow(updated) : null;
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
      const amount = roundGrams(gramsDelta);
      if (!Number.isFinite(amount) || amount < 0) {
        throw new Error('Invalid grams amount');
      }

      const result = await sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);
        const balanceBefore = roundGrams(ing.current_grams);

        if (mode === 'set_morning') {
          const newCurrent = roundGrams(
            amount +
              Number(ing.added_today_grams) -
              Number(ing.deducted_today_grams) -
              Number(ing.manual_deducted_grams || 0),
          );
          const resetAlert = newCurrent > Number(ing.warning_grams || 500) ? 0 : Number(ing.low_alert_active || 0);
          await tx.run(
            `UPDATE ingredients SET morning_grams = ?, current_grams = ?, low_alert_active = ? WHERE id = ?`,
            [amount, newCurrent, resetAlert, ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'morning_set', ?, ?, ?, ?, ?)`,
            [ingredientId, amount, actorUserId, note || 'Утренний остаток', shiftDate, nowIso()],
          );
        } else {
          const newCurrent = roundGrams(balanceBefore + amount);
          const resetAlert = newCurrent > Number(ing.warning_grams || 500) ? 0 : Number(ing.low_alert_active || 0);
          await tx.run(
            `UPDATE ingredients
             SET added_today_grams = added_today_grams + ?, current_grams = ?, low_alert_active = ?
             WHERE id = ?`,
            [amount, newCurrent, resetAlert, ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'restock', ?, ?, ?, ?, ?)`,
            [ingredientId, amount, actorUserId, note || 'Пополнение в смену', shiftDate, nowIso()],
          );
        }

        const updated = mapIngredientRow(await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]));
        return {
          updated,
          shiftDate,
          shiftId: shiftRow ? Number(shiftRow.id) : null,
          balanceBefore,
        };
      });

      if (blackBox && result.updated.currentGrams > 0) {
        blackBox.releaseProtectionAfterExplicitReset();
      }
      recordBlackBoxMutation({
        actor: actorUserId ? `user:${actorUserId}` : 'admin',
        reason: mode === 'set_morning' ? 'morning_set' : 'restock',
        shiftId: result.shiftId,
        shiftDate: result.shiftDate,
        ingredientId,
        deltaGrams: result.updated.currentGrams - result.balanceBefore,
        balanceBefore: result.balanceBefore,
        balanceAfter: result.updated.currentGrams,
      });
      return result.updated;
    },

    async batchOpenShift({ entries = [], actorUserId = null }) {
      const result = await sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ts = nowIso();
        await tx.run(
          `UPDATE shifts SET status = 'open', closed_at = NULL WHERE shift_date = ?`,
          [shiftDate],
        );
        const mutations = [];
        for (const entry of entries) {
          const amount = roundGrams(entry.grams);
          if (!entry.ingredientId || !Number.isFinite(amount) || amount < 0) continue;
          const ing = await tx.get(`SELECT id, current_grams, warning_grams FROM ingredients WHERE id = ?`, [
            entry.ingredientId,
          ]);
          if (!ing) continue;
          const before = roundGrams(ing.current_grams);
          const lowFlag = amount <= Number(ing.warning_grams || 500) ? 1 : 0;
          await tx.run(
            `UPDATE ingredients
             SET morning_grams = ?, added_today_grams = 0, deducted_today_grams = 0,
                 manual_deducted_grams = 0, actual_closing_grams = NULL, current_grams = ?, low_alert_active = ?
             WHERE id = ?`,
            [amount, amount, lowFlag, entry.ingredientId],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'shift_open', ?, ?, ?, ?, ?)`,
            [entry.ingredientId, amount, actorUserId, 'Открытие смены', shiftDate, ts],
          );
          mutations.push({ ingredientId: ing.id, before, after: amount });
        }
        const rows = await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`);
        return {
          ingredients: rows.map(mapIngredientRow),
          shiftDate,
          shiftId: shiftRow ? Number(shiftRow.id) : null,
          mutations,
        };
      });

      if (blackBox) {
        blackBox.releaseProtectionAfterExplicitReset();
        for (const m of result.mutations) {
          blackBox.appendJournalEntry({
            actor: actorUserId ? `user:${actorUserId}` : 'admin',
            reason: 'shift_open',
            shiftId: result.shiftId,
            shiftDate: result.shiftDate,
            ingredientId: m.ingredientId,
            deltaGrams: m.after - m.before,
            balanceBefore: m.before,
            balanceAfter: m.after,
          });
        }
        blackBox.captureSnapshot({
          reason: 'shift_open',
          shiftId: result.shiftId,
          shiftDate: result.shiftDate,
          ingredients: result.ingredients,
        });
      }
      return result.ingredients;
    },

    async recordIngredientWriteOff({ ingredientId, gramsDelta, reason, actorUserId = null }) {
      const amount = roundGrams(gramsDelta);
      const cleanReason = String(reason || '').trim();
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('Укажите положительное количество для списания');
      }
      if (!cleanReason) {
        throw new Error('Укажите причину списания (брак, порча, персонал)');
      }

      const result = await sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);
        const balanceBefore = roundGrams(ing.current_grams);
        const balanceAfter = roundGrams(balanceBefore - amount);

        await tx.run(
          `UPDATE ingredients
           SET manual_deducted_grams = manual_deducted_grams + ?, current_grams = ?
           WHERE id = ?`,
          [amount, balanceAfter, ingredientId],
        );
        await tx.run(
          `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
           VALUES (?, 'write_off', ?, ?, ?, ?, ?)`,
          [ingredientId, -amount, actorUserId, cleanReason, shiftDate, nowIso()],
        );
        const updated = mapIngredientRow(await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]));
        return {
          updated,
          shiftDate,
          shiftId: shiftRow ? Number(shiftRow.id) : null,
          balanceBefore,
        };
      });

      recordBlackBoxMutation({
        actor: actorUserId ? `user:${actorUserId}` : 'admin',
        reason: `write_off:${cleanReason}`,
        shiftId: result.shiftId,
        shiftDate: result.shiftDate,
        ingredientId,
        deltaGrams: -amount,
        balanceBefore: result.balanceBefore,
        balanceAfter: result.updated.currentGrams,
      });
      return result.updated;
    },

    async updateIngredientThreshold({
      ingredientId,
      warningGrams,
      targetGrams = null,
      costPriceRubPerKg = null,
    }) {
      const safeWarn = Math.max(0, roundGrams(warningGrams));
      if (!Number.isFinite(safeWarn)) throw new Error('Некорректный порог предупреждения');

      return sql.transaction(async (tx) => {
        const ing = await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]);
        if (!ing) throw new Error(`Unknown ingredient: ${ingredientId}`);
        const safeTarget =
          targetGrams !== null && Number.isFinite(Number(targetGrams))
            ? Math.max(safeWarn * 2, roundGrams(Number(targetGrams)))
            : Math.max(safeWarn * 2, roundGrams(ing.target_grams || 3000));
        const safeCost =
          costPriceRubPerKg !== null && Number.isFinite(Number(costPriceRubPerKg))
            ? Math.max(0, Math.round(Number(costPriceRubPerKg)))
            : Math.max(0, Math.round(Number(ing.cost_price_rub_per_kg || 0)));
        const nextAlertFlag = Number(ing.current_grams) > safeWarn ? 0 : Number(ing.low_alert_active || 0);
        await tx.run(
          `UPDATE ingredients
           SET warning_grams = ?, target_grams = ?, cost_price_rub_per_kg = ?, low_alert_active = ?
           WHERE id = ?`,
          [safeWarn, safeTarget, safeCost, nextAlertFlag, ingredientId],
        );
        return mapIngredientRow(await tx.get(`SELECT * FROM ingredients WHERE id = ?`, [ingredientId]));
      });
    },

    async saveClosingReconciliation({ actuals = [] }) {
      const updated = await sql.transaction(async (tx) => {
        await ensureCurrentShift(tx);
        for (const row of actuals) {
          if (!row.ingredientId) continue;
          const val = row.actualGrams === null || row.actualGrams === '' ? null : roundGrams(row.actualGrams);
          if (val !== null && (!Number.isFinite(val) || val < 0)) continue;
          await tx.run(
            `UPDATE ingredients SET actual_closing_grams = ? WHERE id = ?`,
            [val, row.ingredientId],
          );
        }
        const rows = await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`);
        return rows.map(mapIngredientRow);
      });
      if (blackBox) {
        const shiftRow = await getActiveShiftRow();
        blackBox.captureSnapshot({
          reason: 'stock_change',
          shiftId: shiftRow ? Number(shiftRow.id) : null,
          shiftDate: shiftRow?.shift_date || todayStr(),
          ingredients: updated,
        });
      }
      return updated;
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
      customerUsername = '',
      phone = '',
      fulfillment = 'pickup',
      paymentMethod = 'cash',
      requestedWaitMinutes = 15,
      comment = '',
      items = [],
      allowStopped = false,
      skipCustomerGuards = false,
      idempotencyKey = null,
    }) {
      if (!Array.isArray(items) || items.length === 0) {
        throw new Error('Order must contain at least one item');
      }
      const cleanIdempotencyKey =
        typeof idempotencyKey === 'string' && idempotencyKey.trim()
          ? idempotencyKey.trim().slice(0, 128)
          : null;

      try {
      return await sql.transaction(async (tx) => {
        if (cleanIdempotencyKey) {
          const existing = await tx.get(`SELECT * FROM orders WHERE idempotency_key = ?`, [
            cleanIdempotencyKey,
          ]);
          if (existing) {
            const mapped = mapOrderRow(existing);
            mapped.deduplicated = true;
            return mapped;
          }
        }

        const normOrderPlatform = String(platform || '').toLowerCase();
        const normOrderUserId = String(platformUserId || '');
        const orderUserRow = userId
          ? await tx.get(`SELECT * FROM users WHERE id = ?`, [userId])
          : await tx.get(`SELECT * FROM users WHERE platform = ? AND platform_user_id = ?`, [
              normOrderPlatform,
              normOrderUserId,
            ]);

        if (source !== 'window' && !skipCustomerGuards) {
          if (orderUserRow && orderUserRow.is_blocked) {
            const reasonSuffix = orderUserRow.blocked_reason ? ` (${orderUserRow.blocked_reason})` : '';
            const err = new Error(`Ваш аккаунт заблокирован для оформления заказов${reasonSuffix}`);
            err.statusCode = 403;
            throw err;
          }

          const resolvedCustomerUsername = String(customerUsername || orderUserRow?.username || '');
          const isAdminExempt =
            Boolean(
              orderUserRow &&
                effectiveRole(
                  orderUserRow.platform,
                  orderUserRow.platform_user_id,
                  orderUserRow.role,
                  orderUserRow.username || '',
                ) === 'admin',
            ) || isSuperAdminId(adminIds, normOrderPlatform, normOrderUserId, resolvedCustomerUsername);

          if (!isAdminExempt) {
            const activeOrderRow = await tx.get(
              `SELECT order_number FROM orders
               WHERE platform = ? AND platform_user_id = ? AND source != 'window'
                 AND status IN ('pending', 'preparing', 'ready')
               ORDER BY id DESC LIMIT 1`,
              [normOrderPlatform, normOrderUserId],
            );
            if (activeOrderRow) {
              const err = new Error(
                `У вас уже есть активный заказ #${activeOrderRow.order_number}. Дождитесь выдачи, чтобы оформить новый`,
              );
              err.statusCode = 409;
              throw err;
            }

            const lastOnlineOrder = await tx.get(
              `SELECT created_at FROM orders
               WHERE platform = ? AND platform_user_id = ? AND source != 'window'
               ORDER BY created_at DESC, id DESC LIMIT 1`,
              [normOrderPlatform, normOrderUserId],
            );
            if (lastOnlineOrder?.created_at) {
              const elapsedMs = nowFn().getTime() - Date.parse(lastOnlineOrder.created_at);
              if (Number.isFinite(elapsedMs) && elapsedMs < 15 * 60_000) {
                const remainingMinutes = Math.max(1, Math.ceil((15 * 60_000 - elapsedMs) / 60_000));
                const err = new Error(
                  `Оформлять заказ можно не чаще 1 раза в 15 минут. Подождите ещё ${remainingMinutes} мин.`,
                );
                err.statusCode = 429;
                err.retryAfterSeconds = Math.max(1, Math.ceil((15 * 60_000 - elapsedMs) / 1000));
                throw err;
              }
            }
          }
        }

        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ts = nowIso();

        const [
          allMenuRows,
          allAddonRows,
          allDrinkRows,
          allMenuRecipes,
          allAddonRecipes,
          allIngRows,
          seqRow,
        ] = await Promise.all([
          tx.all(`SELECT * FROM menu_items WHERE is_active = 1`),
          tx.all(`SELECT * FROM addons WHERE is_active = 1`),
          tx.all(`SELECT * FROM drinks WHERE is_active = 1`),
          tx.all(`SELECT menu_item_id, ingredient_id, grams, exclusion_label FROM menu_item_recipes`),
          tx.all(`SELECT addon_id, ingredient_id, grams FROM addon_recipes`),
          tx.all(`SELECT id, cost_price_rub_per_kg FROM ingredients`),
          tx.get(`SELECT value FROM shop_settings WHERE key = 'next_order_number'`),
        ]);

        const menuById = new Map(allMenuRows.map((r) => [r.id, r]));
        const addonById = new Map(allAddonRows.map((r) => [r.id, r]));
        const drinkById = new Map(allDrinkRows.map((r) => [r.id, r]));
        const ingCostById = new Map(allIngRows.map((r) => [r.id, Number(r.cost_price_rub_per_kg || 0)]));

        const menuRecipesMap = new Map();
        for (const rec of allMenuRecipes) {
          const arr = menuRecipesMap.get(rec.menu_item_id) || [];
          arr.push({
            ingredientId: rec.ingredient_id,
            grams: roundGrams(rec.grams),
            exclusionLabel: rec.exclusion_label || null,
          });
          menuRecipesMap.set(rec.menu_item_id, arr);
        }

        const addonRecipesMap = new Map();
        for (const rec of allAddonRecipes) {
          const arr = addonRecipesMap.get(rec.addon_id) || [];
          arr.push({
            ingredientId: rec.ingredient_id,
            grams: roundGrams(rec.grams),
          });
          addonRecipesMap.set(rec.addon_id, arr);
        }

        const orderNumber = Number.parseInt(seqRow?.value || '104', 10) || 104;
        await tx.run(
          `INSERT INTO shop_settings (key, value) VALUES ('next_order_number', ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
          [String(orderNumber + 1)],
        );

        let totalPriceRub = 0;
        let costTotalKopeks = 0;
        const resolvedItems = [];

        for (const line of items) {
          const qty = Math.max(1, Math.floor(Number(line.quantity || 1)));
          const badOrderErr = (msg) => {
            const err = new Error(msg);
            err.statusCode = 400;
            return err;
          };
          if (line.kind === 'drink') {
            const drink = drinkById.get(line.itemId);
            if (!drink) throw badOrderErr(`Напиток не найден: ${line.itemId}`);
            if (!allowStopped && drink.in_stop_list) {
              throw badOrderErr(`Позиция «${drink.name}» временно на стопе`);
            }
            const unitPriceRub = Math.round(Number(drink.price_rub));
            const lineTotal = unitPriceRub * qty;
            totalPriceRub += lineTotal;
            resolvedItems.push({
              kind: 'drink',
              itemId: drink.id,
              name: drink.name,
              quantity: qty,
              unitPriceRub,
              lineTotalRub: lineTotal,
              unitCostKopeks: 0,
              lineCostKopeks: 0,
              addons: [],
              removedIngredients: [],
              recipeSnapshot: [],
              addonRecipeSnapshots: [],
            });
            continue;
          }

          const dish = menuById.get(line.itemId);
          if (!dish) throw badOrderErr(`Блюдо не найдено: ${line.itemId}`);
          if (!allowStopped && dish.in_stop_list) {
            throw badOrderErr(`Блюдо «${dish.name}» временно на стопе`);
          }

          const addonRows = [];
          const addonRecipeSnapshots = [];
          for (const addonId of line.addonIds || []) {
            const addon = addonById.get(addonId);
            if (!addon) throw badOrderErr(`Добавка не найдена: ${addonId}`);
            if (!allowStopped && addon.in_stop_list) {
              throw badOrderErr(`Добавка «${addon.name}» временно на стопе`);
            }
            const displayName =
              dish.id === 'lyubo-kazachya' && addon.id === 'double-meat'
                ? 'Доп. порция мяса'
                : addon.name;
            addonRows.push({
              id: addon.id,
              name: displayName,
              priceRub: Math.round(Number(addon.price_rub)),
            });
            addonRecipeSnapshots.push({
              addonId: addon.id,
              rows: (addonRecipesMap.get(addon.id) || []).map((r) => ({ ...r })),
            });
          }

          const removedIngredients = Array.isArray(line.removedIngredients) ? line.removedIngredients : [];
          const removedSet = new Set(removedIngredients.map(normalizeLabel));
          const recipeSnapshot = (menuRecipesMap.get(dish.id) || []).map((r) => ({ ...r }));

          // Compute frozen COGS in exact integer kopeks
          let unitCostKopeks = 0;
          for (const rec of recipeSnapshot) {
            if (rec.exclusionLabel && removedSet.has(normalizeLabel(rec.exclusionLabel))) {
              continue;
            }
            const rubPerKg = ingCostById.get(rec.ingredientId) || 0;
            unitCostKopeks += Math.round((rec.grams * rubPerKg * 100) / 1000);
          }
          for (const snap of addonRecipeSnapshots) {
            for (const rec of snap.rows) {
              const rubPerKg = ingCostById.get(rec.ingredientId) || 0;
              unitCostKopeks += Math.round((rec.grams * rubPerKg * 100) / 1000);
            }
          }
          const lineCostKopeks = unitCostKopeks * qty;
          costTotalKopeks += lineCostKopeks;

          const addonsSum = addonRows.reduce((sum, a) => sum + a.priceRub, 0);
          const unitPriceRub = Math.round(Number(dish.price_rub)) + addonsSum;
          const lineTotal = unitPriceRub * qty;
          totalPriceRub += lineTotal;

          resolvedItems.push({
            kind: 'shawarma',
            itemId: dish.id,
            name: dish.name,
            quantity: qty,
            unitPriceRub,
            lineTotalRub: lineTotal,
            unitCostKopeks,
            lineCostKopeks,
            addons: addonRows,
            removedIngredients,
            recipeSnapshot,
            addonRecipeSnapshots,
          });
        }

        const safeWait = [15, 30, 45].includes(Number(requestedWaitMinutes))
          ? Number(requestedWaitMinutes)
          : 15;
        const estimatedReadyAt = new Date(nowFn().getTime() + safeWait * 60_000).toISOString();
        const normPayment = normalizePaymentMethod(paymentMethod);
        const cleanCustomerName = String(customerName || '').trim().slice(0, 80);
        const cleanCustomerUsername = String(customerUsername || orderUserRow?.username || '')
          .trim()
          .replace(/^@+/, '')
          .slice(0, 80);
        const cleanPhone = String(phone || '').trim().slice(0, 40);

        const inserted = await tx.run(
          `INSERT INTO orders (
            order_number, source, status, user_id, platform, platform_user_id,
            customer_name, customer_username, phone, fulfillment, payment_method, requested_wait_minutes, extra_delay_minutes,
            estimated_ready_at, comment, total_price_rub, cost_total_kopeks, idempotency_key, shift_id,
            items_json, inventory_deducted, staff_notifications_json, shift_date, created_at
          ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, '[]', ?, ?)
          ${sql.dialect === 'postgres' ? 'RETURNING id' : ''}`,
          [
            orderNumber,
            source,
            userId,
            platform,
            String(platformUserId),
            cleanCustomerName,
            cleanCustomerUsername,
            cleanPhone,
            fulfillment === 'dine_in' ? 'dine_in' : 'pickup',
            normPayment,
            safeWait,
            estimatedReadyAt,
            comment || '',
            totalPriceRub,
            costTotalKopeks,
            cleanIdempotencyKey,
            shiftRow ? Number(shiftRow.id) : null,
            JSON.stringify(resolvedItems),
            shiftDate,
            ts,
          ],
        );

        if (source !== 'window' && !skipCustomerGuards && (cleanCustomerName || cleanPhone)) {
          await tx.run(
            `UPDATE users
             SET saved_name = COALESCE(NULLIF(?, ''), saved_name),
                 phone = COALESCE(NULLIF(?, ''), phone),
                 updated_at = ?
             WHERE platform = ? AND platform_user_id = ?`,
            [cleanCustomerName, cleanPhone, ts, String(platform || '').toLowerCase(), String(platformUserId || '')],
          );
        }

        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [inserted.lastInsertRowid]);
        const mapped = mapOrderRow(row);
        mapped.deduplicated = false;
        return mapped;
      });
      } catch (err) {
        const errCode = String(err?.code || '');
        const errMsg = String(err?.message || '');
        if (
          cleanIdempotencyKey &&
          (errCode === 'SQLITE_CONSTRAINT_UNIQUE' ||
            errCode === '23505' ||
            /UNIQUE constraint failed.*idempotency_key|duplicate key/i.test(errMsg))
        ) {
          const existing = await sql.get(`SELECT * FROM orders WHERE idempotency_key = ?`, [
            cleanIdempotencyKey,
          ]);
          if (existing) {
            const mapped = mapOrderRow(existing);
            mapped.deduplicated = true;
            return mapped;
          }
        }
        throw err;
      }
    },

    async getOrderById(orderId) {
      const row = await sql.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
      return row ? mapOrderRow(row) : null;
    },

    async listOrders({ status = 'all', source = 'all', dateFrom = null, dateTo = null, search = '', limit = 150, offset = 0 } = {}) {
      const conditions = [];
      const params = [];

      if (status === 'active') {
        conditions.push(`status IN ('pending', 'preparing')`);
      } else if (status === 'kds') {
        conditions.push(`status IN ('pending', 'preparing', 'ready')`);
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
      const cleanSearch = String(search || '').trim();
      if (cleanSearch) {
        conditions.push(`(CAST(order_number AS TEXT) LIKE ? OR LOWER(COALESCE(customer_name, '')) LIKE ? OR COALESCE(phone, '') LIKE ? OR LOWER(COALESCE(comment, '')) LIKE ?)`);
        const pat = `%${cleanSearch.toLowerCase()}%`;
        params.push(pat, pat, pat, pat);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(Math.max(1, Math.min(500, Number(limit) || 150)), Math.max(0, Number(offset) || 0));
      const rows = await sql.all(
        `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        params,
      );
      return rows.map(mapOrderRow);
    },

    async listOrdersPaginated({ status = 'all', source = 'all', dateFrom = null, dateTo = null, search = '', limit = 40, offset = 0 } = {}) {
      const conditions = [];
      const params = [];
      if (status === 'active') conditions.push(`o.status IN ('pending', 'preparing')`);
      else if (status && status !== 'all') {
        conditions.push(`o.status = ?`);
        params.push(status);
      }
      if (source && source !== 'all') {
        conditions.push(`o.source = ?`);
        params.push(source);
      }
      if (dateFrom) {
        conditions.push(`o.shift_date >= ?`);
        params.push(dateFrom);
      }
      if (dateTo) {
        conditions.push(`o.shift_date <= ?`);
        params.push(dateTo);
      }
      const cleanSearch = String(search || '').trim();
      if (cleanSearch) {
        conditions.push(`(CAST(o.order_number AS TEXT) LIKE ? OR LOWER(COALESCE(o.customer_name, '')) LIKE ? OR COALESCE(o.phone, '') LIKE ? OR LOWER(COALESCE(o.comment, '')) LIKE ?)`);
        const pat = `%${cleanSearch.toLowerCase()}%`;
        params.push(pat, pat, pat, pat);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRow = await sql.get(`SELECT COUNT(*) AS cnt FROM orders o ${whereClause}`, params);
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 40));
      const safeOffset = Math.max(0, Number(offset) || 0);
      const rows = await sql.all(
        `SELECT o.*, u.is_blocked AS customer_is_blocked, u.blocked_reason AS customer_blocked_reason
         FROM orders o
         LEFT JOIN users u ON u.platform = o.platform AND u.platform_user_id = o.platform_user_id
         ${whereClause}
         ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset],
      );
      return {
        orders: rows.map(mapOrderRow),
        total: Number(countRow?.cnt || 0),
        limit: safeLimit,
        offset: safeOffset,
      };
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
        if (!row) {
          const err = new Error('Заказ не найден');
          err.statusCode = 404;
          throw err;
        }
        if (row.status === 'cancelled' || row.status === 'ready' || row.status === 'issued') {
          const err = new Error(
            row.status === 'ready'
              ? 'Заказ уже готов к выдаче'
              : row.status === 'issued'
                ? 'Заказ уже выдан клиенту'
                : 'Отменённый заказ нельзя принять в работу',
          );
          err.statusCode = 409;
          throw err;
        }
        if (row.status === 'preparing') {
          const already = mapOrderRow(row);
          Object.defineProperty(already, '_transitionedNow', { value: false, enumerable: false });
          return already;
        }
        const totalWait = Number(row.requested_wait_minutes) + Number(row.extra_delay_minutes);
        const estimatedReadyAt = new Date(nowFn().getTime() + totalWait * 60_000).toISOString();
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
        if (!row) {
          const err = new Error('Заказ не найден');
          err.statusCode = 404;
          throw err;
        }
        if (row.status === 'cancelled' || row.status === 'ready' || row.status === 'issued') {
          const err = new Error('Нельзя продлить время для уже завершённого или готового заказа');
          err.statusCode = 409;
          throw err;
        }

        const baseTime = row.estimated_ready_at ? new Date(row.estimated_ready_at).getTime() : nowFn().getTime();
        const shiftedTime = new Date(Math.max(baseTime, nowFn().getTime()) + extraMinutes * 60_000).toISOString();
        await tx.run(
          `UPDATE orders SET extra_delay_minutes = extra_delay_minutes + ?, estimated_ready_at = ? WHERE id = ?`,
          [extraMinutes, shiftedTime, orderId],
        );
        return mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
      });
    },

    async markOrderReady(orderId, { paymentMethod = null } = {}) {
      const txResult = await sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) {
          const err = new Error('Заказ не найден');
          err.statusCode = 404;
          throw err;
        }
        if (row.status === 'cancelled' || row.status === 'issued') {
          const err = new Error(
            row.status === 'cancelled'
              ? 'Нельзя отметить готовым уже отменённый заказ'
              : 'Заказ уже выдан клиенту',
          );
          err.statusCode = 409;
          throw err;
        }
        const previousStatus = row.status;

        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ts = nowIso();
        let inventoryDeductedNow = false;
        const deductedByIngredient = {};
        const triggeredLowStockAlerts = [];
        const journalMoves = [];

        if (!row.inventory_deducted) {
          const items = JSON.parse(row.items_json);
          const needsMenuFallback = items.some(
            (l) => l.kind === 'shawarma' && !Array.isArray(l.recipeSnapshot),
          );
          const needsAddonFallback = items.some(
            (l) => l.kind === 'shawarma' && !Array.isArray(l.addonRecipeSnapshots),
          );

          const fallbackMenuMap = new Map();
          const fallbackAddonMap = new Map();
          if (needsMenuFallback) {
            const mRows = await tx.all(`SELECT menu_item_id, ingredient_id, grams, exclusion_label FROM menu_item_recipes`);
            for (const rec of mRows) {
              const arr = fallbackMenuMap.get(rec.menu_item_id) || [];
              arr.push({
                ingredientId: rec.ingredient_id,
                grams: roundGrams(rec.grams),
                exclusionLabel: rec.exclusion_label || null,
              });
              fallbackMenuMap.set(rec.menu_item_id, arr);
            }
          }
          if (needsAddonFallback) {
            const aRows = await tx.all(`SELECT addon_id, ingredient_id, grams FROM addon_recipes`);
            for (const rec of aRows) {
              const arr = fallbackAddonMap.get(rec.addon_id) || [];
              arr.push({ ingredientId: rec.ingredient_id, grams: roundGrams(rec.grams) });
              fallbackAddonMap.set(rec.addon_id, arr);
            }
          }

          for (const line of items) {
            if (line.kind !== 'shawarma') continue;
            const qty = Math.max(1, Math.floor(Number(line.quantity || 1)));
            const removedSet = new Set((line.removedIngredients || []).map(normalizeLabel));

            const recipeRows = Array.isArray(line.recipeSnapshot)
              ? line.recipeSnapshot
              : fallbackMenuMap.get(line.itemId) || [];

            for (const rec of recipeRows) {
              const exclusion = rec.exclusionLabel ?? rec.exclusion_label ?? null;
              if (exclusion && removedSet.has(normalizeLabel(exclusion))) {
                continue;
              }
              const delta = roundGrams(rec.grams) * qty;
              const ingId = rec.ingredientId ?? rec.ingredient_id;
              deductedByIngredient[ingId] = (deductedByIngredient[ingId] || 0) + delta;
            }

            if (Array.isArray(line.addonRecipeSnapshots)) {
              for (const snap of line.addonRecipeSnapshots) {
                for (const rec of snap.rows || []) {
                  const delta = roundGrams(rec.grams) * qty;
                  deductedByIngredient[rec.ingredientId] =
                    (deductedByIngredient[rec.ingredientId] || 0) + delta;
                }
              }
            } else {
              for (const addon of line.addons || []) {
                for (const rec of fallbackAddonMap.get(addon.id) || []) {
                  const delta = roundGrams(rec.grams) * qty;
                  deductedByIngredient[rec.ingredientId] =
                    (deductedByIngredient[rec.ingredientId] || 0) + delta;
                }
              }
            }
          }

          const allIngredients = await tx.all(`SELECT * FROM ingredients`);
          const ingById = new Map(allIngredients.map((i) => [i.id, i]));

          for (const [ingredientId, rawGramsUsed] of Object.entries(deductedByIngredient)) {
            const gramsUsed = roundGrams(rawGramsUsed);
            if (gramsUsed <= 0) continue;
            const ing = ingById.get(ingredientId);
            if (!ing) continue;
            const before = roundGrams(ing.current_grams);
            const after = roundGrams(before - gramsUsed);
            const warn = roundGrams(ing.warning_grams || 500);
            const shouldTriggerLowAlert = after <= warn && Number(ing.low_alert_active || 0) === 0;
            const nextAlertFlag = shouldTriggerLowAlert ? 1 : Number(ing.low_alert_active || 0);

            await tx.run(
              `UPDATE ingredients
               SET deducted_today_grams = deducted_today_grams + ?, current_grams = ?, low_alert_active = ?
               WHERE id = ?`,
              [gramsUsed, after, nextAlertFlag, ingredientId],
            );
            await tx.run(
              `INSERT INTO inventory_movements (
                ingredient_id, movement_type, grams_delta, order_id, note, shift_date, created_at
              ) VALUES (?, 'order_deduction', ?, ?, ?, ?, ?)`,
              [ingredientId, -gramsUsed, orderId, `Заказ #${row.order_number}`, shiftDate, ts],
            );

            journalMoves.push({
              ingredientId,
              deltaGrams: -gramsUsed,
              balanceBefore: before,
              balanceAfter: after,
              shiftId: shiftRow ? Number(shiftRow.id) : null,
              shiftDate,
            });
            if (shouldTriggerLowAlert) {
              triggeredLowStockAlerts.push({
                id: ing.id,
                name: ing.name,
                unit: ing.unit,
                pieceWeightGrams: Number(ing.piece_weight_grams || 0),
                currentGrams: after,
                warningGrams: warn,
              });
            }
          }

          inventoryDeductedNow = true;
        }

        const nextPayment = paymentMethod ? normalizePaymentMethod(paymentMethod) : row.payment_method || 'cash';
        await tx.run(
          `UPDATE orders
           SET status = 'ready', payment_method = ?, ready_at = COALESCE(ready_at, ?), inventory_deducted = 1
           WHERE id = ?`,
          [nextPayment, ts, orderId],
        );

        const updated = mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
        return {
          order: updated,
          statusTransitionedNow: previousStatus !== 'ready',
          inventoryDeductedNow,
          deductedByIngredient,
          triggeredLowStockAlerts,
          journalMoves,
        };
      });

      if (txResult.inventoryDeductedNow && txResult.journalMoves.length > 0) {
        for (const jm of txResult.journalMoves) {
          recordBlackBoxMutation({
            actor: 'kitchen',
            reason: `order_ready:#${txResult.order.orderNumber}`,
            orderId: txResult.order.id,
            shiftId: jm.shiftId,
            shiftDate: jm.shiftDate,
            ingredientId: jm.ingredientId,
            deltaGrams: jm.deltaGrams,
            balanceBefore: jm.balanceBefore,
            balanceAfter: jm.balanceAfter,
          });
        }
      }

      return {
        order: txResult.order,
        statusTransitionedNow: txResult.statusTransitionedNow,
        inventoryDeductedNow: txResult.inventoryDeductedNow,
        deductedByIngredient: txResult.deductedByIngredient,
        triggeredLowStockAlerts: txResult.triggeredLowStockAlerts,
      };
    },

    async issueOrder(orderId) {
      return sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) {
          const err = new Error('Заказ не найден');
          err.statusCode = 404;
          throw err;
        }
        if (row.status === 'issued') {
          const err = new Error('Заказ уже выдан клиенту');
          err.statusCode = 409;
          throw err;
        }
        if (row.status === 'cancelled') {
          const err = new Error('Отменённый заказ нельзя отметить выданным');
          err.statusCode = 400;
          throw err;
        }
        if (row.status !== 'ready') {
          const err = new Error('Сначала отметьте заказ готовым перед выдачей');
          err.statusCode = 400;
          throw err;
        }
        const ts = nowIso();
        await tx.run(
          `UPDATE orders SET status = 'issued', issued_at = COALESCE(issued_at, ?) WHERE id = ?`,
          [ts, orderId],
        );
        return mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]));
      });
    },

    async cancelOrder(orderId, { stockAction = null, cancelReason = '', actorUserId = null } = {}) {
      const txResult = await sql.transaction(async (tx) => {
        const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId]);
        if (!row) {
          const err = new Error('Заказ не найден');
          err.statusCode = 404;
          throw err;
        }
        if (row.status === 'cancelled') {
          const err = new Error('Заказ уже отменён');
          err.statusCode = 409;
          throw err;
        }

        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ts = nowIso();
        const journalMoves = [];

        let resolvedAction = 'none';
        if (row.inventory_deducted) {
          if (stockAction !== 'return' && stockAction !== 'writeoff') {
            const err = new Error(
              'Заказ уже списан со склада. Выберите действие: вернуть продукты на склад или списать в порчу/брак',
            );
            err.statusCode = 400;
            throw err;
          }
          resolvedAction = stockAction;

          const dedRows = await tx.all(
            `SELECT ingredient_id, grams_delta FROM inventory_movements WHERE order_id = ? AND movement_type = 'order_deduction'`,
            [orderId],
          );
          const allIngs = await tx.all(`SELECT * FROM ingredients`);
          const ingById = new Map(allIngs.map((i) => [i.id, i]));

          for (const d of dedRows) {
            const used = Math.abs(roundGrams(d.grams_delta));
            if (used <= 0) continue;
            const ing = ingById.get(d.ingredient_id);
            if (!ing) continue;
            const before = roundGrams(ing.current_grams);

            if (stockAction === 'return') {
              const after = roundGrams(before + used);
              const resetAlert = after > Number(ing.warning_grams || 500) ? 0 : Number(ing.low_alert_active || 0);
              await tx.run(
                `UPDATE ingredients
                 SET deducted_today_grams = MAX(0, deducted_today_grams - ?), current_grams = ?, low_alert_active = ?
                 WHERE id = ?`,
                [used, after, resetAlert, ing.id],
              );
              await tx.run(
                `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, order_id, actor_user_id, note, shift_date, created_at)
                 VALUES (?, 'order_return', ?, ?, ?, ?, ?, ?)`,
                [ing.id, used, orderId, actorUserId, `Возврат при отмене #${row.order_number}`, shiftDate, ts],
              );
              journalMoves.push({
                ingredientId: ing.id,
                deltaGrams: used,
                balanceBefore: before,
                balanceAfter: after,
                shiftId: shiftRow ? Number(shiftRow.id) : null,
                shiftDate,
                reason: `order_cancel_return:#${row.order_number}`,
              });
            } else {
              // 'writeoff': shift grams from order sales deduction to manual writeoff/spoilage; stock stays physically used
              await tx.run(
                `UPDATE ingredients
                 SET deducted_today_grams = MAX(0, deducted_today_grams - ?),
                     manual_deducted_grams = manual_deducted_grams + ?
                 WHERE id = ?`,
                [used, used, ing.id],
              );
              await tx.run(
                `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, order_id, actor_user_id, note, shift_date, created_at)
                 VALUES (?, 'write_off', ?, ?, ?, ?, ?, ?)`,
                [ing.id, -used, orderId, actorUserId, `Отмена заказа #${row.order_number} (порча/брак)`, shiftDate, ts],
              );
              journalMoves.push({
                ingredientId: ing.id,
                deltaGrams: 0,
                balanceBefore: before,
                balanceAfter: before,
                shiftId: shiftRow ? Number(shiftRow.id) : null,
                shiftDate,
                reason: `order_cancel_writeoff:#${row.order_number}`,
              });
            }
          }
        }

        const cleanReason = String(cancelReason || '').trim().slice(0, 240);
        await tx.run(
          `UPDATE orders
           SET status = 'cancelled', cancel_stock_action = ?, cancel_reason = ?, cancelled_at = COALESCE(cancelled_at, ?)
           WHERE id = ?`,
          [resolvedAction, cleanReason, ts, orderId],
        );
        return {
          order: mapOrderRow(await tx.get(`SELECT * FROM orders WHERE id = ?`, [orderId])),
          journalMoves,
        };
      });

      for (const jm of txResult.journalMoves) {
        recordBlackBoxMutation({
          actor: actorUserId ? `user:${actorUserId}` : 'kitchen',
          reason: jm.reason,
          orderId: txResult.order.id,
          shiftId: jm.shiftId,
          shiftDate: jm.shiftDate,
          ingredientId: jm.ingredientId,
          deltaGrams: jm.deltaGrams,
          balanceBefore: jm.balanceBefore,
          balanceAfter: jm.balanceAfter,
        });
      }
      return txResult.order;
    },

    async saveOrderStaffNotifications(orderId, notifications) {
      await sql.run(`UPDATE orders SET staff_notifications_json = ? WHERE id = ?`, [
        JSON.stringify(notifications),
        orderId,
      ]);
    },

    async getShiftStatus() {
      const shiftDate = todayStr();
      const [activeShift, unclosedPrevRows, activeOrders] = await Promise.all([
        sql.get(`SELECT * FROM shifts WHERE shift_date = ?`, [shiftDate]),
        sql.all(`SELECT * FROM shifts WHERE shift_date < ? AND status = 'open' ORDER BY shift_date DESC`, [
          shiftDate,
        ]),
        sql.all(
          `SELECT id, order_number, status, source, total_price_rub FROM orders WHERE status IN ('pending', 'preparing') ORDER BY id ASC`,
        ),
      ]);
      return {
        shiftDate,
        activeShift: activeShift
          ? {
              id: Number(activeShift.id),
              shiftDate: activeShift.shift_date,
              status: activeShift.status,
              openedAt: activeShift.opened_at,
              closedAt: activeShift.closed_at || null,
            }
          : null,
        unclosedPreviousShifts: unclosedPrevRows.map((s) => ({
          id: Number(s.id),
          shiftDate: s.shift_date,
          openedAt: s.opened_at,
        })),
        unfinishedOrders: activeOrders.map((o) => ({
          id: Number(o.id),
          orderNumber: Number(o.order_number),
          status: o.status,
          source: o.source,
          totalPriceRub: Number(o.total_price_rub),
        })),
      };
    },

    async claimOverduePendingOrders({ olderThanMinutes = 5, now = nowFn() } = {}) {
      const cutoffIso = new Date(now.getTime() - olderThanMinutes * 60_000).toISOString();
      const ts = now.toISOString();
      return sql.transaction(async (tx) => {
        const candidates = await tx.all(
          `SELECT id FROM orders
           WHERE status = 'pending'
             AND source != 'window'
             AND pending_alert_sent_at IS NULL
             AND created_at <= ?
           ORDER BY id ASC`,
          [cutoffIso],
        );
        const claimed = [];
        for (const c of candidates) {
          const upd = await tx.run(
            `UPDATE orders SET pending_alert_sent_at = ?
             WHERE id = ? AND status = 'pending' AND pending_alert_sent_at IS NULL`,
            [ts, c.id],
          );
          if (Number(upd.changes || 0) > 0) {
            const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [c.id]);
            if (row) claimed.push(mapOrderRow(row));
          }
        }
        return claimed;
      });
    },

    async autoArchiveStaleReadyOrders({ olderThanHours = 4, now = nowFn() } = {}) {
      const cutoffIso = new Date(now.getTime() - olderThanHours * 3_600_000).toISOString();
      const ts = now.toISOString();
      return sql.transaction(async (tx) => {
        const candidates = await tx.all(
          `SELECT id FROM orders
           WHERE status = 'ready'
             AND ((ready_at IS NOT NULL AND ready_at <= ?) OR (ready_at IS NULL AND created_at <= ?))
           ORDER BY id ASC`,
          [cutoffIso, cutoffIso],
        );
        const archived = [];
        for (const c of candidates) {
          const upd = await tx.run(
            `UPDATE orders SET status = 'issued', auto_closed = 1, issued_at = ?
             WHERE id = ? AND status = 'ready'`,
            [ts, c.id],
          );
          if (Number(upd.changes || 0) > 0) {
            const row = await tx.get(`SELECT * FROM orders WHERE id = ?`, [c.id]);
            if (row) archived.push(mapOrderRow(row));
          }
        }
        return archived;
      });
    },

    async getDayBackupSummary(shiftDate = todayStr()) {
      const row = await sql.get(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_price_rub), 0) AS rev
         FROM orders
         WHERE shift_date = ? AND status != 'cancelled'`,
        [shiftDate],
      );
      return {
        shiftDate,
        ordersCount: Number(row?.cnt || 0),
        totalRevenueRub: Math.round(Number(row?.rev || 0)),
      };
    },

    async closeShift({ actorUserId = null, note = '', force = false, closeDate = null } = {}) {
      const targetDate = closeDate || todayStr();
      const status = await this.getShiftStatus();
      if (!force && !closeDate && status.unfinishedOrders.length > 0) {
        return {
          ok: false,
          warning: 'UNFINISHED_ORDERS',
          unfinishedOrders: status.unfinishedOrders,
        };
      }
      const ts = nowIso();
      const autoArchivedOrders = await sql.transaction(async (tx) => {
        await tx.run(
          `UPDATE shifts
           SET status = 'closed', closed_at = ?, closed_by_user_id = ?, close_note = ?
           WHERE shift_date = ?`,
          [ts, actorUserId, String(note || '').trim(), targetDate],
        );
        // Close any older lingering open shifts if explicitly forced on current close
        if (force && !closeDate) {
          await tx.run(
            `UPDATE shifts SET status = 'closed', closed_at = ?, close_note = COALESCE(close_note, 'Автозакрытие со сменой') WHERE shift_date < ? AND status = 'open'`,
            [ts, targetDate],
          );
        }

        // Auto-archive any lingering ready orders on shift close without re-deducting inventory
        const readyRows = await tx.all(
          `SELECT id FROM orders WHERE status = 'ready' AND shift_date <= ? ORDER BY id ASC`,
          [targetDate],
        );
        const archived = [];
        for (const r of readyRows) {
          const upd = await tx.run(
            `UPDATE orders SET status = 'issued', auto_closed = 1, issued_at = ? WHERE id = ? AND status = 'ready'`,
            [ts, r.id],
          );
          if (Number(upd.changes || 0) > 0) {
            const ordRow = await tx.get(`SELECT * FROM orders WHERE id = ?`, [r.id]);
            if (ordRow) archived.push(mapOrderRow(ordRow));
          }
        }
        return archived;
      });
      if (blackBox) {
        const ingredients = await this.listIngredients();
        blackBox.captureSnapshot({
          reason: 'shift_close',
          shiftDate: targetDate,
          shiftId: status.activeShift?.id || null,
          ingredients,
        });
      }
      return { ok: true, shiftDate: targetDate, closedAt: ts, autoArchivedOrders };
    },

    async getEveningReport({ dateFrom = null, dateTo = null } = {}) {
      const targetDate = dateFrom || todayStr();
      const endDate = dateTo || targetDate;

      const [ingredients, settings, shiftStatus, rows] = await Promise.all([
        this.listIngredients(),
        this.getShopSettings(),
        this.getShiftStatus(),
        sql.all(
          `SELECT source, status, payment_method, total_price_rub, cost_total_kopeks, items_json
           FROM orders
           WHERE shift_date >= ? AND shift_date <= ?`,
          [targetDate, endDate],
        ),
      ]);

      let totalRevenueRub = 0;
      let onlineRevenueRub = 0;
      let windowRevenueRub = 0;
      let onlineCount = 0;
      let windowCount = 0;
      let cancelledCount = 0;
      let cancelledAmountRub = 0;
      let costTotalKopeks = 0;
      const bySource = { telegram: 0, max: 0, web: 0, window: 0 };
      const byPayment = { cash: 0, transfer: 0, card: 0 };
      const soldMap = new Map();

      for (const row of rows) {
        const price = Math.round(Number(row.total_price_rub || 0));
        if (row.status === 'cancelled') {
          cancelledCount += 1;
          cancelledAmountRub += price;
          continue;
        }

        totalRevenueRub += price;
        costTotalKopeks += Number(row.cost_total_kopeks || 0);
        const src = String(row.source || 'web');
        bySource[src] = (bySource[src] || 0) + price;
        const pay = normalizePaymentMethod(row.payment_method);
        byPayment[pay] = (byPayment[pay] || 0) + price;

        const isWindow = src === 'window';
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
          prev.revenueRub += Math.round(Number(line.lineTotalRub || 0));
          soldMap.set(key, prev);
        }
      }

      const soldByMenuItem = [...soldMap.values()].sort((a, b) => b.totalQty - a.totalQty);
      const recentMovements = await sql.all(
        `SELECT m.*, i.name AS ingredient_name
         FROM inventory_movements m
         LEFT JOIN ingredients i ON i.id = m.ingredient_id
         WHERE m.shift_date >= ? AND m.shift_date <= ? AND m.movement_type IN ('write_off', 'restock', 'shift_open', 'order_return')
         ORDER BY m.id DESC
         LIMIT 40`,
        [targetDate, endDate],
      );

      const ordersCount = onlineCount + windowCount;
      const averageCheckRub = ordersCount > 0 ? Math.round(totalRevenueRub / ordersCount) : 0;
      const discrepancies = ingredients.filter(
        (i) => i.discrepancyGrams !== null && i.discrepancyGrams !== 0,
      );
      const totalDiscrepancyCostRub =
        Math.round(
          discrepancies.reduce((sum, d) => sum + Number(d.discrepancyCostRub || 0), 0) * 100,
        ) / 100;

      const summaryLines = [
        `Любо-Шаурма • Отчёт за смену ${targetDate}${endDate !== targetDate ? ` – ${endDate}` : ''}`,
        `Выручка: ${totalRevenueRub} ₽ (заказов: ${ordersCount}, ср. чек: ${averageCheckRub} ₽)`,
        `Онлайн: ${onlineRevenueRub} ₽ (${onlineCount} зак.) · Окно: ${windowRevenueRub} ₽ (${windowCount} зак.)`,
        `Касса: Нал ${byPayment.cash} ₽ · Перевод ${byPayment.transfer} ₽ · Карта ${byPayment.card} ₽`,
        ...(cancelledCount > 0 ? [`Отменено: ${cancelledCount} зак. на ${cancelledAmountRub} ₽`] : []),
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
          ? discrepancies.map((d) => {
              const costNote =
                d.discrepancyCostRub !== null ? ` (${d.discrepancyCostRub > 0 ? '+' : ''}${d.discrepancyCostRub} ₽)` : '';
              return `• ${d.name}: ${d.discrepancyGrams > 0 ? `+${d.discrepancyGrams}` : d.discrepancyGrams} г${costNote} (план ${d.expectedGrams} г / факт ${d.actualClosingGrams} г)`;
            })
          : ['• Без расхождений / сверка не заполнялась']),
      ];

      return {
        shiftDate: targetDate,
        endDate,
        cookCanEditStock: settings.cookCanEditStock,
        shiftStatus,
        ingredients,
        soldByMenuItem,
        recentMovements: recentMovements.map((m) => ({
          id: Number(m.id),
          ingredientId: m.ingredient_id,
          ingredientName: m.ingredient_name || m.ingredient_id,
          movementType: m.movement_type,
          gramsDelta: roundGrams(m.grams_delta),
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
          cancelledCount,
          cancelledAmountRub,
          costTotalRub: Math.round(costTotalKopeks) / 100,
          totalDiscrepancyCostRub,
          bySource,
          byPayment,
        },
      };
    },

    async restoreStockFromSnapshot({ snapshotIngredients = [], actorUserId = null, reason = 'restore' }) {
      const currentBefore = await this.listIngredients();
      if (blackBox) {
        blackBox.captureSnapshot({
          reason: 'pre_reset',
          ingredients: currentBefore,
        });
      }

      const result = await sql.transaction(async (tx) => {
        const shiftDate = await ensureCurrentShift(tx);
        const shiftRow = await getActiveShiftRow(tx);
        const ts = nowIso();
        const beforeById = new Map(currentBefore.map((i) => [i.id, i]));
        const applied = [];

        for (const row of snapshotIngredients) {
          if (!row?.id) continue;
          const prev = beforeById.get(row.id);
          if (!prev) continue;
          const nextCurrent = roundGrams(row.currentGrams);
          const nextMorning = row.morningGrams !== undefined ? roundGrams(row.morningGrams) : nextCurrent;
          const nextAdded = row.addedTodayGrams !== undefined ? roundGrams(row.addedTodayGrams) : 0;
          const nextDed = row.deductedTodayGrams !== undefined ? roundGrams(row.deductedTodayGrams) : 0;
          const nextManual = row.manualDeductedTodayGrams !== undefined ? roundGrams(row.manualDeductedTodayGrams) : 0;
          const alertFlag = nextCurrent <= prev.warningGrams ? 1 : 0;

          await tx.run(
            `UPDATE ingredients
             SET morning_grams = ?, added_today_grams = ?, deducted_today_grams = ?,
                 manual_deducted_grams = ?, current_grams = ?, actual_closing_grams = NULL, low_alert_active = ?
             WHERE id = ?`,
            [nextMorning, nextAdded, nextDed, nextManual, nextCurrent, alertFlag, prev.id],
          );
          await tx.run(
            `INSERT INTO inventory_movements (ingredient_id, movement_type, grams_delta, actor_user_id, note, shift_date, created_at)
             VALUES (?, 'restore', ?, ?, ?, ?, ?)`,
            [prev.id, nextCurrent - prev.currentGrams, actorUserId, `Откат из снимка (${reason})`, shiftDate, ts],
          );
          applied.push({
            id: prev.id,
            name: prev.name,
            beforeGrams: prev.currentGrams,
            afterGrams: nextCurrent,
            deltaGrams: nextCurrent - prev.currentGrams,
          });
        }
        const refreshed = (await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`)).map(mapIngredientRow);
        return {
          ingredients: refreshed,
          applied,
          shiftDate,
          shiftId: shiftRow ? Number(shiftRow.id) : null,
        };
      });

      if (blackBox) {
        blackBox.releaseProtectionAfterExplicitReset();
        for (const item of result.applied) {
          blackBox.appendJournalEntry({
            actor: actorUserId ? `user:${actorUserId}` : 'cli:restore-stock',
            reason: `restore:${reason}`,
            shiftId: result.shiftId,
            shiftDate: result.shiftDate,
            ingredientId: item.id,
            deltaGrams: item.deltaGrams,
            balanceBefore: item.beforeGrams,
            balanceAfter: item.afterGrams,
          });
        }
        blackBox.captureSnapshot({
          reason: 'stock_change',
          shiftId: result.shiftId,
          shiftDate: result.shiftDate,
          ingredients: result.ingredients,
        });
      }

      return result;
    },

    async cleanStartReset({ actorUserId = null } = {}) {
      const beforeIngredients = await this.listIngredients();
      if (blackBox) {
        blackBox.captureSnapshot({
          reason: 'pre_reset',
          ingredients: beforeIngredients,
        });
      }

      const result = await sql.transaction(async (tx) => {
        const shiftDate = todayStr();
        const ts = nowIso();
        await tx.run(`DELETE FROM inventory_movements`);
        await tx.run(`DELETE FROM orders`);
        await tx.run(`DELETE FROM shifts`);
        await tx.run(`DELETE FROM staff_link_codes`);
        await tx.run(
          `INSERT INTO shop_settings (key, value) VALUES ('next_order_number', '104')
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        );
        await tx.run(
          `UPDATE ingredients
           SET morning_grams = current_grams, added_today_grams = 0, deducted_today_grams = 0,
               manual_deducted_grams = 0, actual_closing_grams = NULL, shift_date = ?`,
          [shiftDate],
        );
        await tx.run(
          `INSERT INTO shifts (shift_date, status, opened_at, open_note)
           VALUES (?, 'open', ?, 'Чистый старт')`,
          [shiftDate, ts],
        );
        return {
          shiftDate,
          ingredients: (await tx.all(`SELECT * FROM ingredients ORDER BY name ASC`)).map(mapIngredientRow),
        };
      });

      if (blackBox) {
        blackBox.appendJournalEntry({
          actor: actorUserId ? `user:${actorUserId}` : 'superadmin',
          reason: 'clean_start_reset',
          shiftDate: result.shiftDate,
          ingredientId: '*',
          deltaGrams: 0,
          balanceBefore: 0,
          balanceAfter: 0,
        });
        blackBox.captureSnapshot({
          reason: 'shift_open',
          shiftDate: result.shiftDate,
          ingredients: result.ingredients,
        });
      }
      return { ok: true, shiftDate: result.shiftDate };
    },

    async captureStockSnapshot(reason = 'manual') {
      if (!blackBox) return null;
      const [ingredients, lastOrd, shiftRow] = await Promise.all([
        this.listIngredients(),
        sql.get(`SELECT id FROM orders ORDER BY id DESC LIMIT 1`),
        getActiveShiftRow(),
      ]);
      return blackBox.captureSnapshot({
        reason,
        shiftId: shiftRow ? Number(shiftRow.id) : null,
        shiftDate: shiftRow?.shift_date || todayStr(),
        lastOrderId: lastOrd ? Number(lastOrd.id) : null,
        ingredients,
      });
    },

    async backupDatabaseToFile(destFilePath) {
      return sql.backupToFile(destFilePath);
    },

    async ping() {
      const row = await sql.get(`SELECT 1 AS ok`);
      return Boolean(row?.ok === 1 || row?.ok === '1');
    },

    async close() {
      await sql.close();
    },
  };
}
