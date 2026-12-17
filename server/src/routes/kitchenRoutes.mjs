import { Router } from 'express';
import { toGramsFromInput } from '../config/units.mjs';
import { requireRole } from '../middleware/auth.mjs';

export const SAUCE_APPLICATION_RULE =
  'Правило нанесения соуса: 30 г на основу лаваша + 30 г на овощи двумя полосами из дозатора.';

function parseOrderIdParam(rawId) {
  const clean = String(rawId || '').trim();
  if (!/^\d+$/.test(clean)) return null;
  const id = Number.parseInt(clean, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function createKitchenRoutes({ db, hub, orderService, nowFn = () => new Date() }) {
  const router = Router();
  router.use(requireRole('cook', 'admin'));

  router.get('/stock', async (_req, res) => {
    const summary = await db.getKitchenStockSummary();
    res.json(summary);
  });

  router.get('/recipes', async (_req, res) => {
    const recipes = await db.listRecipes();
    const ingredients = await db.listIngredients();
    res.json({
      ...recipes,
      ingredients,
      sauceRule: SAUCE_APPLICATION_RULE,
    });
  });

  router.post('/stock/restock', async (req, res) => {
    const settings = await db.getShopSettings();
    if (req.authUser.role !== 'admin' && !settings.cookCanEditStock) {
      return res.status(403).json({ error: 'Ввод остатков и прихода поваром отключён администратором' });
    }
    const { ingredientId, amount, unit = 'g', mode = 'add', note = '' } = req.body || {};
    const ingredients = await db.listIngredients();
    const targetIng = ingredients.find((i) => i.id === ingredientId);
    if (!targetIng) {
      return res.status(400).json({ error: 'Укажите корректный ингредиент' });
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

  router.get('/orders', async (req, res) => {
    const status = req.query.status || 'active';
    const orders = await db.listOrders({ status });
    res.json({ orders });
  });

  router.patch('/wait-time', async (req, res) => {
    const waitMinutes = await db.setGlobalWaitMinutes(req.body?.waitMinutes);
    hub.broadcastAll('settings:updated', { waitMinutes });
    res.json({ waitMinutes });
  });

  router.post('/online-pause', async (req, res) => {
    const { minutes = null, indefinite = false, active = true, reason = '' } = req.body || {};
    const settings = await db.setOnlinePause({
      minutes: minutes !== null && minutes !== undefined ? Number(minutes) : null,
      indefinite: Boolean(indefinite),
      active: Boolean(active),
      reason,
      now: nowFn(),
    });
    hub.broadcastAll('settings:updated', { settings });
    res.json({ settings });
  });

  router.delete('/online-pause', async (_req, res) => {
    const settings = await db.setOnlinePause({ active: false, now: nowFn() });
    hub.broadcastAll('settings:updated', { settings });
    res.json({ settings });
  });

  router.patch('/stop-list', async (req, res) => {
    const { kind = 'menu', id, inStopList } = req.body || {};
    if (!id) {
      return res.status(400).json({ error: 'Укажите ID позиции' });
    }
    await db.toggleStopList({ kind, id, inStopList: Boolean(inStopList) });
    hub.broadcastAll('catalog:updated', { kind, id, inStopList: Boolean(inStopList) });
    return res.json({ ok: true });
  });

  router.post('/orders/window', async (req, res) => {
    const {
      customerName = 'Окно',
      phone = '',
      fulfillment = 'pickup',
      paymentMethod = 'cash',
      requestedWaitMinutes,
      comment = '',
      items = [],
      idempotencyKey = null,
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
      return res.status(400).json({ error: 'Добавьте от 1 до 30 позиций в заказ' });
    }
    for (const line of items) {
      const qty = Number(line?.quantity ?? 1);
      if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
        return res.status(400).json({ error: 'Количество позиции должно быть от 1 до 50' });
      }
    }

    const order = await orderService.placeWindowOrder({
      actorUser: req.authUser,
      customerName,
      phone,
      fulfillment,
      paymentMethod,
      requestedWaitMinutes,
      comment: String(comment || '').slice(0, 300),
      items,
      idempotencyKey: idempotencyKey || req.get('x-idempotency-key') || null,
    });
    return res.status(order.deduplicated ? 200 : 201).json({ order });
  });

  router.post('/orders/:id/accept', async (req, res) => {
    const orderId = parseOrderIdParam(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'Некорректный ID заказа' });
    const order = await orderService.acceptOrder(orderId);
    return res.json({ order });
  });

  router.post('/orders/:id/delay', async (req, res) => {
    const orderId = parseOrderIdParam(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'Некорректный ID заказа' });
    const extraMinutes = Number(req.body?.extraMinutes) || 15;
    const order = await orderService.delayOrder(orderId, extraMinutes);
    return res.json({ order });
  });

  router.post('/orders/:id/ready', async (req, res) => {
    const orderId = parseOrderIdParam(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'Некорректный ID заказа' });
    const result = await orderService.markOrderReady(orderId, {
      paymentMethod: req.body?.paymentMethod || null,
    });
    return res.json(result);
  });

  router.post('/orders/:id/issue', async (req, res) => {
    const orderId = parseOrderIdParam(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'Некорректный ID заказа' });
    const order = await orderService.issueOrder(orderId);
    return res.json({ order });
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const orderId = parseOrderIdParam(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'Некорректный ID заказа' });
    const order = await orderService.cancelOrder(orderId, {
      stockAction: req.body?.stockAction || null,
      cancelReason: req.body?.cancelReason || '',
      actorUserId: req.authUser.id,
    });
    return res.json({ order });
  });

  return router;
}
