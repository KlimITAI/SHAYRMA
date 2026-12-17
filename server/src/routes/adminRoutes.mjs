import { Router } from 'express';
import { toGramsFromInput } from '../config/units.mjs';
import { requireRole } from '../middleware/auth.mjs';

export function createAdminRoutes({ db, hub, orderService, notifications = null }) {
  const router = Router();
  router.use(requireRole('admin'));

  router.post('/test-order', async (req, res) => {
    const order = await orderService.createFakeTestOrder(req.authUser);
    res.status(201).json({ order });
  });

  router.get('/orders', async (req, res) => {
    const { status = 'all', source = 'all', dateFrom = null, dateTo = null, limit = '150' } = req.query;
    const orders = await db.listOrders({
      status: String(status),
      source: String(source),
      dateFrom: dateFrom ? String(dateFrom) : null,
      dateTo: dateTo ? String(dateTo) : null,
      limit: Number.parseInt(String(limit), 10) || 150,
    });
    res.json({ orders });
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
    if (!Number.isFinite(warningGrams) || warningGrams < 0) {
      return res.status(400).json({ error: 'Укажите корректный порог предупреждения' });
    }
    const ingredient = await db.updateIngredientThreshold({
      ingredientId: req.params.ingredientId,
      warningGrams,
      targetGrams,
    });
    hub.broadcastToStaff('inventory:updated', { ingredientId: req.params.ingredientId });
    return res.json({ ingredient });
  });

  router.post('/inventory/reconcile', async (req, res) => {
    const rawActuals = Array.isArray(req.body?.actuals) ? req.body.actuals : [];
    const ingredients = await db.listIngredients();
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const normalized = rawActuals.map((row) => {
      const target = byId.get(row.ingredientId);
      if (row.actualAmount === '' || row.actualAmount === null || row.actualAmount === undefined) {
        return { ingredientId: row.ingredientId, actualGrams: row.actualGrams ?? null };
      }
      const grams = toGramsFromInput({
        amount: row.actualAmount,
        unit: row.unit || 'g',
        pieceWeightGrams: target?.pieceWeightGrams || 0,
      });
      return { ingredientId: row.ingredientId, actualGrams: grams };
    });

    await db.saveClosingReconciliation({ actuals: normalized });
    const report = await db.getEveningReport({});
    hub.broadcastToStaff('inventory:updated', { mode: 'reconcile' });
    res.json(report);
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
    const item = await db.upsertMenuItem(req.body || {});
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: item.id });
    res.status(201).json({ item });
  });

  router.put('/menu-items/:id', async (req, res) => {
    const item = await db.upsertMenuItem({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: item.id });
    res.json({ item });
  });

  router.delete('/menu-items/:id', async (req, res) => {
    await db.deleteMenuItem(req.params.id);
    hub.broadcastAll('catalog:updated', { kind: 'menu', id: req.params.id });
    res.json({ ok: true });
  });

  router.put('/addons/:id', async (req, res) => {
    const addon = await db.upsertAddon({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'addon', id: req.params.id });
    res.json({ addon });
  });

  router.put('/drinks/:id', async (req, res) => {
    const drink = await db.upsertDrink({ ...(req.body || {}), id: req.params.id });
    hub.broadcastAll('catalog:updated', { kind: 'drink', id: req.params.id });
    res.json({ drink });
  });

  router.put('/recipes/menu/:menuItemId', async (req, res) => {
    const item = await db.saveMenuRecipe(
      req.params.menuItemId,
      Array.isArray(req.body?.rows) ? req.body.rows : [],
    );
    hub.broadcastAll('catalog:updated', { kind: 'recipe', id: req.params.menuItemId });
    res.json({ ok: true, item });
  });

  router.put('/recipes/addon/:addonId', async (req, res) => {
    await db.saveAddonRecipe(req.params.addonId, Array.isArray(req.body?.rows) ? req.body.rows : []);
    hub.broadcastToStaff('catalog:updated', { kind: 'addon-recipe', id: req.params.addonId });
    res.json({ ok: true });
  });

  router.get('/staff', async (_req, res) => {
    const staff = await db.listStaffDirectory();
    res.json({ staff });
  });

  router.post('/staff', async (req, res) => {
    const { platform, platformUserId, firstName, role } = req.body || {};
    if (!platform || !platformUserId) {
      return res.status(400).json({ error: 'Укажите платформу и user_id сотрудника' });
    }
    const member = await db.upsertStaffMember({
      platform,
      platformUserId,
      firstName: firstName || 'Сотрудник',
      role: role === 'admin' ? 'admin' : 'cook',
    });
    return res.json({ member });
  });

  router.delete('/staff/:platform/:platformUserId', async (req, res) => {
    await db.revokeStaffAccess({
      platform: req.params.platform,
      platformUserId: req.params.platformUserId,
    });
    res.json({ ok: true });
  });

  return router;
}
