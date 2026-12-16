import { Router } from 'express';
import { requireRole } from '../middleware/auth.mjs';

export function createAdminRoutes({ db, hub, orderService }) {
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
    const num = Number(amount);
    if (!ingredientId || !Number.isFinite(num) || num < 0) {
      return res.status(400).json({ error: 'Укажите ингредиент и корректное количество' });
    }
    const gramsDelta = unit === 'kg' ? Math.round(num * 1000) : Math.round(num);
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
    await db.saveMenuRecipe(req.params.menuItemId, Array.isArray(req.body?.rows) ? req.body.rows : []);
    hub.broadcastToStaff('catalog:updated', { kind: 'recipe', id: req.params.menuItemId });
    res.json({ ok: true });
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
