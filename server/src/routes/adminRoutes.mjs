import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { toGramsFromInput } from '../config/units.mjs';
import { requireRole } from '../middleware/auth.mjs';
import { requireEnvSuperAdmin } from '../middleware/security.mjs';

export function createAdminRoutes({
  db,
  hub,
  orderService,
  notifications = null,
  blackBox = null,
  backupService = null,
  config = null,
}) {
  const router = Router();
  router.use(requireRole('admin'));

  router.post('/test-order', async (req, res) => {
    const order = await orderService.createFakeTestOrder(req.authUser);
    res.status(201).json({ order });
  });

  router.get('/orders', async (req, res) => {
    const {
      status = 'all',
      source = 'all',
      dateFrom = null,
      dateTo = null,
      search = '',
      limit = '100',
      offset = '0',
    } = req.query;

    const result = await db.listOrdersPaginated({
      status: String(status),
      source: String(source),
      dateFrom: dateFrom ? String(dateFrom) : null,
      dateTo: dateTo ? String(dateTo) : null,
      search: String(search || ''),
      limit: Number.parseInt(String(limit), 10) || 100,
      offset: Number.parseInt(String(offset), 10) || 0,
    });
    res.json(result);
  });

  router.get('/shifts/status', async (_req, res) => {
    const status = await db.getShiftStatus();
    res.json(status);
  });

  router.post('/shifts/close', async (req, res) => {
    const { force = false, note = '', closeDate = null } = req.body || {};
    const closeResult = await db.closeShift({
      actorUserId: req.authUser.id,
      note,
      force: Boolean(force),
      closeDate: closeDate ? String(closeDate) : null,
    });
    if (!closeResult.ok) {
      return res.status(409).json({
        error: `Есть незавершённые заказы в работе (${closeResult.unfinishedOrders.length} шт.)`,
        warning: closeResult.warning,
        unfinishedOrders: closeResult.unfinishedOrders,
      });
    }

    let backupInfo = null;
    if (backupService) {
      backupInfo = await backupService.createBackup('shift_close').catch(() => null);
    }

    const report = await db.getEveningReport({
      dateFrom: closeResult.shiftDate,
      dateTo: closeResult.shiftDate,
    });
    for (const archivedOrder of closeResult.autoArchivedOrders || []) {
      hub.broadcastToStaff('order:updated', { order: archivedOrder });
      if (archivedOrder.source !== 'window' && archivedOrder.platform && archivedOrder.platformUserId) {
        hub.sendToUser(archivedOrder.platform, archivedOrder.platformUserId, 'order:updated', { order: archivedOrder });
      }
    }
    if (backupService && config?.backupChatId) {
      void backupService
        .exportBackupToTelegram({
          reason: 'shift_close',
          targetChatId: config.backupChatId,
          captionMeta: {
            shiftDate: closeResult.shiftDate,
            ordersCount: report?.revenue?.ordersCount || 0,
            totalRevenueRub: report?.revenue?.totalRevenueRub || 0,
          },
        })
        .catch(() => undefined);
    }
    if (notifications) {
      void notifications.notifyAdminsEvent(`🔒 Смена ${closeResult.shiftDate} закрыта.\n\n${report.summaryText}`);
    }
    hub.broadcastToStaff('inventory:updated', { mode: 'shift-close' });
    return res.json({
      ok: true,
      ...closeResult,
      autoArchivedCount: (closeResult.autoArchivedOrders || []).length,
      backup: backupInfo ? { fileName: backupInfo.fileName } : null,
      report,
    });
  });

  router.get('/inventory/report', async (req, res) => {
    const dateFrom = req.query.dateFrom ? String(req.query.dateFrom) : null;
    const dateTo = req.query.dateTo ? String(req.query.dateTo) : null;
    const report = await db.getEveningReport({ dateFrom, dateTo });
    res.json(report);
  });

  router.post('/inventory/restock', async (req, res) => {
    const { ingredientId, amount, unit = 'g', mode = 'add', note = '' } = req.body || {};
    const ingredients = await db.listIngredients();
    const targetIng = ingredients.find((i) => i.id === ingredientId);
    if (!targetIng) {
      return res.status(400).json({ error: 'Укажите ингредиент' });
    }
    const gramsDelta = toGramsFromInput({
      amount,
      unit,
      pieceWeightGrams: targetIng.pieceWeightGrams,
    });
    if (gramsDelta === null) {
      return res.status(400).json({ error: 'Укажите корректное количество' });
    }
    const ingredient = await db.recordIngredientRestock({
      ingredientId,
      gramsDelta,
      mode: mode === 'set_morning' ? 'set_morning' : 'add',
      note,
      actorUserId: req.authUser.id,
    });
    hub.broadcastToStaff('inventory:updated', { ingredientId });
    return res.json({ ingredient });
  });

  router.post('/inventory/open-shift', async (req, res) => {
    const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const ingredients = await db.listIngredients();
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const normalized = [];

    for (const row of rawEntries) {
      const target = byId.get(row.ingredientId);
      if (!target) continue;
      const grams = toGramsFromInput({
        amount: row.amount ?? row.grams,
        unit: row.unit || 'g',
        pieceWeightGrams: target.pieceWeightGrams,
      });
      if (grams !== null) {
        normalized.push({ ingredientId: target.id, grams });
      }
    }

    const updated = await db.batchOpenShift({ entries: normalized, actorUserId: req.authUser.id });
    hub.broadcastToStaff('inventory:updated', { mode: 'open-shift' });
    if (notifications) {
      void notifications.notifyAdminsEvent(
        `☀️ Смена открыта (${updated[0]?.shiftDate || ''}). Стартовые остатки обновлены по ${updated.length} позициям.`,
      );
    }
    res.json({ ingredients: updated });
  });

  router.post('/inventory/write-off', async (req, res) => {
    const { ingredientId, amount, unit = 'g', reason = '' } = req.body || {};
    const ingredients = await db.listIngredients();
    const targetIng = ingredients.find((i) => i.id === ingredientId);
    if (!targetIng) {
      return res.status(400).json({ error: 'Укажите ингредиент' });
    }
    const gramsDelta = toGramsFromInput({
      amount,
      unit,
      pieceWeightGrams: targetIng.pieceWeightGrams,
    });
    if (!gramsDelta || gramsDelta <= 0) {
      return res.status(400).json({ error: 'Укажите положительное количество для списания' });
    }
    if (!String(reason || '').trim()) {
      return res.status(400).json({ error: 'Укажите причину списания (брак, порча, персонал)' });
    }
    const ingredient = await db.recordIngredientWriteOff({
      ingredientId,
      gramsDelta,
      reason: String(reason).trim(),
      actorUserId: req.authUser.id,
    });
    hub.broadcastToStaff('inventory:updated', { ingredientId, mode: 'write-off' });
    return res.json({ ingredient });
  });

  router.patch('/inventory/:ingredientId/threshold', async (req, res) => {
    const warningGrams = Number(req.body?.warningGrams);
    const targetGrams = req.body?.targetGrams !== undefined ? Number(req.body.targetGrams) : null;
    const costPriceRubPerKg =
      req.body?.costPriceRubPerKg !== undefined ? Number(req.body.costPriceRubPerKg) : null;
    if (!Number.isFinite(warningGrams) || warningGrams < 0) {
      return res.status(400).json({ error: 'Укажите корректный порог предупреждения' });
    }
    if (costPriceRubPerKg !== null && (!Number.isFinite(costPriceRubPerKg) || costPriceRubPerKg < 0)) {
      return res.status(400).json({ error: 'Укажите корректную закупочную цену' });
    }
    const ingredient = await db.updateIngredientThreshold({
      ingredientId: req.params.ingredientId,
      warningGrams,
      targetGrams,
      costPriceRubPerKg,
    });
    hub.broadcastToStaff('inventory:updated', { ingredientId: req.params.ingredientId });
    return res.json({ ingredient });
  });

  router.post('/inventory/reconcile', async (req, res) => {
    const rawActuals = Array.isArray(req.body?.actuals) ? req.body.actuals : [];
    const ingredients = await db.listIngredients();
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const normalized = [];
    for (const row of rawActuals) {
      const target = byId.get(row.ingredientId);
      if (!target) continue;
      if (row.actualAmount === '' || row.actualAmount === null || row.actualAmount === undefined) {
        normalized.push({ ingredientId: row.ingredientId, actualGrams: row.actualGrams ?? null });
        continue;
      }
      const grams = toGramsFromInput({
        amount: row.actualAmount,
        unit: row.unit || 'g',
        pieceWeightGrams: target.pieceWeightGrams || 0,
      });
      if (grams === null) {
        return res.status(400).json({ error: `Укажите корректный остаток для «${target.name}»` });
      }
      normalized.push({ ingredientId: row.ingredientId, actualGrams: grams });
    }

    await db.saveClosingReconciliation({ actuals: normalized });
    const report = await db.getEveningReport({});
    hub.broadcastToStaff('inventory:updated', { mode: 'reconcile' });
    return res.json(report);
  });

  router.patch('/settings/cook-stock', async (req, res) => {
    const cookCanEditStock = await db.setCookCanEditStock(Boolean(req.body?.cookCanEditStock));
    hub.broadcastToStaff('inventory:updated', { cookCanEditStock });
    hub.broadcastAll('catalog:updated', { cookCanEditStock });
    res.json({ cookCanEditStock });
  });

  router.post('/inventory/send-telegram-report', async (req, res) => {
    const dateFrom = req.body?.dateFrom ? String(req.body.dateFrom) : null;
    const dateTo = req.body?.dateTo ? String(req.body.dateTo) : null;
    const report = await db.getEveningReport({ dateFrom, dateTo });
    const result = notifications
      ? await notifications.sendReportToAdmins(report.summaryText)
      : { sentCount: 0 };
    res.json({ ok: true, sentCount: result.sentCount, summaryText: report.summaryText });
  });

  router.get('/catalog', async (_req, res) => {
    const catalog = await db.getBootstrapCatalog();
    const ingredients = await db.listIngredients();
    const recipes = await db.listRecipes();
    res.json({
      ...catalog,
      ingredients,
      ...recipes,
    });
  });

  router.post('/menu-items', async (req, res) => {
    const price = Number(req.body?.priceRub);
    const weight = Number(req.body?.weightGrams);
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(weight) || weight <= 0) {
      return res.status(400).json({ error: 'Цена должна быть >= 0, вес > 0' });
    }
    const item = await db.upsertMenuItem(req.body || {});
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: item.id });
    return res.status(201).json({ item });
  });

  router.put('/menu-items/:id', async (req, res) => {
    const price = Number(req.body?.priceRub);
    const weight = Number(req.body?.weightGrams);
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(weight) || weight <= 0) {
      return res.status(400).json({ error: 'Цена должна быть >= 0, вес > 0' });
    }
    const item = await db.upsertMenuItem({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: item.id });
    return res.json({ item });
  });

  router.delete('/menu-items/:id', async (req, res) => {
    await db.deleteMenuItem(req.params.id);
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: req.params.id });
    res.json({ ok: true });
  });

  router.put('/addons/:id', async (req, res) => {
    const price = Number(req.body?.priceRub);
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Цена добавки не может быть отрицательной' });
    }
    const addon = await db.upsertAddon({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'addon', id: req.params.id });
    return res.json({ addon });
  });

  router.put('/drinks/:id', async (req, res) => {
    const price = Number(req.body?.priceRub);
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ error: 'Цена напитка не может быть отрицательной' });
    }
    const drink = await db.upsertDrink({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'drink', id: req.params.id });
    return res.json({ drink });
  });

  router.put('/recipes/menu/:menuItemId', async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    for (const r of rows) {
      if (Number(r?.grams) < 0) {
        return res.status(400).json({ error: 'Граммовка в техкарте не может быть отрицательной' });
      }
    }
    const item = await db.saveMenuRecipe(req.params.menuItemId, rows);
    hub.broadcastAll('catalog:updated', { kind: 'recipe', id: req.params.menuItemId });
    return res.json({ ok: true, item });
  });

  router.put('/recipes/addon/:addonId', async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    for (const r of rows) {
      if (Number(r?.grams) < 0) {
        return res.status(400).json({ error: 'Граммовка добавки не может быть отрицательной' });
      }
    }
    await db.saveAddonRecipe(req.params.addonId, rows);
    hub.broadcastToStaff('catalog:updated', { kind: 'addon-recipe', id: req.params.addonId });
    return res.json({ ok: true });
  });

  router.patch('/settings/large-order-threshold', async (req, res) => {
    const threshold = await db.setLargeOrderThreshold(req.body?.thresholdRub);
    const settings = await db.getShopSettings();
    hub.broadcastAll('settings:updated', { settings });
    return res.json({ largeOrderThresholdRub: threshold, settings });
  });

  router.get('/customers', async (req, res) => {
    const {
      search = '',
      blockedOnly = 'false',
      limit = '100',
      offset = '0',
    } = req.query;
    const customers = await db.listCustomers({
      search: String(search || ''),
      blockedOnly: String(blockedOnly) === 'true',
      limit: Number.parseInt(String(limit), 10) || 100,
      offset: Number.parseInt(String(offset), 10) || 0,
    });
    res.json({ customers });
  });

  router.patch('/customers/:platform/:platformUserId/block', async (req, res) => {
    const blocked = Boolean(req.body?.blocked);
    const reason = String(req.body?.reason || '').trim();
    const user = await db.setCustomerBlocked({
      platform: req.params.platform,
      platformUserId: req.params.platformUserId,
      blocked,
      reason,
    });
    if (hub.syncUserSession) {
      hub.syncUserSession(user);
    } else {
      hub.sendToUser(user.platform, user.platformUserId, 'user:updated', { user });
    }
    hub.broadcastToStaff?.('user:updated', { user });
    res.json({ user });
  });

  router.get('/staff', async (_req, res) => {
    const staff = await db.listStaffDirectory();
    res.json({ staff });
  });

  router.post('/staff', async (req, res) => {
    const { platform, platformUserId, firstName, role, linkedTelegramId, linkedMaxId } = req.body || {};
    if (!platform || !platformUserId) {
      return res.status(400).json({ error: 'Укажите платформу и user_id сотрудника' });
    }
    const member = await db.upsertStaffMember({
      platform,
      platformUserId,
      firstName: firstName || 'Сотрудник',
      role: role === 'admin' ? 'admin' : 'cook',
      linkedTelegramId,
      linkedMaxId,
    });
    if (hub.syncUserSession) {
      hub.syncUserSession(member);
    }
    return res.json({ member });
  });

  router.post('/staff/link-code', async (req, res) => {
    const { role = 'cook', targetName = '' } = req.body || {};
    const generated = await db.createStaffLinkCode({
      actorUserId: req.authUser.id,
      role,
      targetName,
    });
    return res.json(generated);
  });

  router.delete('/staff/:platform/:platformUserId', async (req, res) => {
    const revokedUser = await db.revokeStaffAccess({
      platform: req.params.platform,
      platformUserId: req.params.platformUserId,
      actorUser: req.authUser,
    });
    if (revokedUser && hub.syncUserSession) {
      hub.syncUserSession(revokedUser);
    }
    res.json({ ok: true });
  });

  // Black box stock snapshots & DB backup controls
  router.get('/blackbox', async (_req, res) => {
    if (!blackBox) {
      return res.json({ enabled: false, snapshots: [], latest: null, journal: [], backups: [] });
    }
    const stats = blackBox.getStats();
    const snapshots = blackBox.listSnapshots().slice(0, 30).map((s) => ({
      fileName: s.fileName,
      sizeBytes: s.sizeBytes,
      mtimeIso: s.mtimeIso,
    }));
    const latest = blackBox.readLatestSnapshot();
    const journal = blackBox.readRecentJournalLines(30);
    const backups = backupService
      ? backupService.listBackups().slice(0, 14).map((b) => ({
          fileName: b.fileName,
          sizeBytes: b.sizeBytes,
          createdAt: b.createdAt,
        }))
      : [];
    return res.json({
      enabled: true,
      lastSnapshotAt: stats.lastSnapshotAt,
      latestProtectedFromZeroOverwrite: stats.latestProtectedFromZeroOverwrite,
      snapshotCount: stats.snapshotCount,
      snapshots,
      latest,
      journal,
      backups,
    });
  });

  router.post('/blackbox/snapshot', async (_req, res) => {
    const captured = await db.captureStockSnapshot('manual');
    if (!captured) {
      return res.status(400).json({ error: 'Модуль снимков склада не активен' });
    }
    return res.json({
      ok: true,
      fileName: path.basename(captured.filePath),
      capturedAtLocal: captured.snapshot.capturedAtLocal,
    });
  });

  router.get('/blackbox/download/latest', (_req, res) => {
    if (!blackBox) return res.status(404).json({ error: 'Чёрный ящик не активен' });
    const latestPath = blackBox.getStats().latestPath;
    if (!fs.existsSync(latestPath)) return res.status(404).json({ error: 'Снимок ещё не создан' });
    return res.download(latestPath, 'lyubo-stock-latest.json');
  });

  router.get('/blackbox/download/journal', (_req, res) => {
    if (!blackBox) return res.status(404).json({ error: 'Чёрный ящик не активен' });
    const journalPath = blackBox.getStats().journalPath;
    if (!fs.existsSync(journalPath)) return res.status(404).json({ error: 'Журнал изменений пока пуст' });
    return res.download(journalPath, 'lyubo-stock-journal.jsonl');
  });

  router.post('/blackbox/send-telegram', async (_req, res) => {
    if (!blackBox || !notifications) {
      return res.status(400).json({ error: 'Отправка в Telegram недоступна' });
    }
    const stats = blackBox.getStats();
    let latestPath = stats.latestPath;
    if (!fs.existsSync(latestPath)) {
      const cap = await db.captureStockSnapshot('manual');
      latestPath = cap?.filePath || latestPath;
    }
    const buf = fs.readFileSync(latestPath);
    const sent = await notifications.sendDocumentToTelegramAdmins({
      filename: path.basename(latestPath),
      buffer: buf,
      caption: '📦 Аварийный снимок склада «Любо-Шаурма»',
    });
    return res.json({ ok: true, sentCount: sent.sentCount });
  });

  router.post('/blackbox/restore', requireEnvSuperAdmin, async (req, res) => {
    if (!blackBox) return res.status(400).json({ error: 'Модуль снимков склада не активен' });
    const { fileName = '', dryRun = true, confirm = '' } = req.body || {};

    let targetSnapshot = null;
    let resolvedName = 'latest.json';
    if (fileName) {
      const safeName = path.basename(String(fileName));
      const fullPath = path.join(blackBox.getStats().snapshotsDir, safeName);
      if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Выбранный снимок не найден' });
      }
      targetSnapshot = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      resolvedName = safeName;
    } else {
      targetSnapshot = blackBox.readLatestSnapshot();
    }

    if (!targetSnapshot || !Array.isArray(targetSnapshot.ingredients)) {
      return res.status(404).json({ error: 'Нет корректного снимка для восстановления' });
    }

    const current = await db.listIngredients();
    const currentById = new Map(current.map((i) => [i.id, i]));
    const preview = targetSnapshot.ingredients
      .filter((row) => currentById.has(row.id))
      .map((row) => {
        const cur = currentById.get(row.id);
        return {
          id: row.id,
          name: cur.name,
          beforeGrams: cur.currentGrams,
          afterGrams: Math.round(Number(row.currentGrams || 0)),
          deltaGrams: Math.round(Number(row.currentGrams || 0)) - cur.currentGrams,
        };
      });

    if (dryRun) {
      return res.json({
        dryRun: true,
        fileName: resolvedName,
        capturedAtLocal: targetSnapshot.capturedAtLocal,
        reason: targetSnapshot.reason,
        preview,
      });
    }

    if (confirm !== 'RESTORE') {
      return res.status(400).json({ error: 'Требуется явное подтверждение RESTORE' });
    }

    const restored = await db.restoreStockFromSnapshot({
      snapshotIngredients: targetSnapshot.ingredients,
      actorUserId: req.authUser.id,
      reason: `admin:${resolvedName}`,
    });
    hub.broadcastToStaff('inventory:updated', { mode: 'restore' });
    if (notifications) {
      void notifications.notifyAdminsEvent(
        `♻️ Главный админ восстановил склад из снимка ${resolvedName} (${targetSnapshot.capturedAtLocal}).`,
      );
    }
    return res.json({ dryRun: false, fileName: resolvedName, applied: restored.applied });
  });

  router.post('/backups/create', async (_req, res) => {
    if (!backupService) return res.status(400).json({ error: 'Сервис бэкапов не активен' });
    const created = await backupService.createBackup('manual');
    return res.json({ ok: true, fileName: created.fileName, sizeBytes: created.sizeBytes, createdAt: created.createdAt });
  });

  router.get('/backups/download/latest', async (_req, res) => {
    if (!backupService) return res.status(400).json({ error: 'Сервис бэкапов не активен' });
    let list = backupService.listBackups();
    if (list.length === 0) {
      await backupService.createBackup('download');
      list = backupService.listBackups();
    }
    if (list.length === 0) return res.status(404).json({ error: 'Бэкап не найден' });
    return res.download(list[0].fullPath, list[0].fileName);
  });

  router.post('/backups/send-telegram', async (_req, res) => {
    if (!backupService || !notifications) {
      return res.status(400).json({ error: 'Отправка бэкапа в Telegram недоступна' });
    }
    const exported = await backupService.exportBackupToTelegram({
      reason: 'manual',
      targetChatId: config?.backupChatId || null,
      forceAdminsFallback: true,
    });
    return res.json({
      ok: true,
      sentCount: exported.sentCount,
      fileName: exported.fileName,
      blackBoxIncluded: exported.blackBoxIncluded,
    });
  });

  router.post('/clean-start', requireEnvSuperAdmin, async (req, res) => {
    if (req.body?.confirm !== 'CLEAN_START') {
      return res.status(400).json({ error: 'Подтвердите действие строкой CLEAN_START' });
    }
    let backupFileName = null;
    if (backupService) {
      const b = await backupService.createBackup('pre_clean_start').catch(() => null);
      backupFileName = b?.fileName || null;
    }
    const result = await db.cleanStartReset({ actorUserId: req.authUser.id });
    hub.broadcastAll('catalog:updated', { mode: 'clean-start' });
    hub.broadcastToStaff('inventory:updated', { mode: 'clean-start' });
    if (notifications) {
      void notifications.notifyAdminsEvent(
        `🧹 Выполнен «Чистый старт» (удалены тестовые заказы и смены, каталог и техкарты сохранены). Снимок pre_reset создан.`,
      );
    }
    return res.json({ ok: true, ...result, backupFileName });
  });

  return router;
}
