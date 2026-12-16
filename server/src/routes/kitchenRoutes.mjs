import { Router } from 'express';
import { requireRole } from '../middleware/auth.mjs';

export function createKitchenRoutes({ db, hub, orderService }) {
  const router = Router();
  router.use(requireRole('cook', 'admin'));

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
      requestedWaitMinutes,
      comment = '',
      items = [],
    } = req.body || {};

    const order = await orderService.placeWindowOrder({
      actorUser: req.authUser,
      customerName,
      phone,
      fulfillment,
      requestedWaitMinutes,
      comment,
      items,
    });
    res.status(201).json({ order });
  });

  router.post('/orders/:id/accept', async (req, res) => {
    const order = await orderService.acceptOrder(Number(req.params.id));
    res.json({ order });
  });

  router.post('/orders/:id/delay', async (req, res) => {
    const extraMinutes = Number(req.body?.extraMinutes) || 15;
    const order = await orderService.delayOrder(Number(req.params.id), extraMinutes);
    res.json({ order });
  });

  router.post('/orders/:id/ready', async (req, res) => {
    const result = await orderService.markOrderReady(Number(req.params.id));
    res.json(result);
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const order = await orderService.cancelOrder(Number(req.params.id));
    res.json({ order });
  });

  return router;
}
