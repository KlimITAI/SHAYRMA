import { getShopScheduleState } from './shopSchedule.mjs';

function isValidPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function createOrderService({
  db,
  hub,
  notifications,
  shopConfig,
  awaitNotifications = true,
}) {
  function broadcastOrderUpdate(order, event = 'order:updated') {
    hub.broadcastToStaff(event, { order });
    if (order.source !== 'window' && order.platform && order.platformUserId) {
      hub.sendToUser(order.platform, order.platformUserId, event, { order });
    }
  }

  async function dispatchNotifications(taskFn) {
    let job;
    try {
      // Invoke taskFn synchronously so queue jobs are registered before HTTP/webhook resolves or drain() runs
      job = Promise.resolve(taskFn());
    } catch (err) {
      console.error('Background notification dispatch failed:', err instanceof Error ? err.message : String(err));
      return;
    }
    const handled = job.catch((err) => {
      console.error('Background notification dispatch failed:', err instanceof Error ? err.message : String(err));
    });
    if (awaitNotifications) {
      await handled;
    }
  }

  return {
    async placeCustomerOrder({
      source,
      platform,
      platformUserId,
      userId = null,
      customerName = '',
      customerUsername = '',
      phone = '',
      fulfillment = 'pickup',
      paymentMethod = 'cash',
      requestedWaitMinutes,
      comment = '',
      items = [],
      idempotencyKey = null,
      now = new Date(),
    }) {
      const schedule = getShopScheduleState(now, shopConfig);
      if (!schedule.isAcceptingOnlineOrders) {
        const err = new Error(schedule.blockedReason || 'Онлайн-заказы сейчас закрыты');
        err.statusCode = 403;
        throw err;
      }

      const settings = await db.getShopSettings(now);
      if (settings.onlinePaused) {
        const untilLabel = settings.onlinePausedIndefinite
          ? 'до снятия поваром'
          : `до ${settings.onlinePausedUntilLocal}`;
        const reasonText = settings.pauseReason ? ` (${settings.pauseReason})` : '';
        const err = new Error(
          `🔥 Сейчас высокая загрузка на кухне. Приём онлайн-заказов на паузе ${untilLabel}${reasonText}`,
        );
        err.statusCode = 423;
        throw err;
      }

      if (source === 'web' && !isValidPhone(phone)) {
        const err = new Error('Для заказа из браузера укажите корректный номер телефона (от 10 цифр)');
        err.statusCode = 400;
        throw err;
      }

      const waitMinutes = [15, 30, 45].includes(Number(requestedWaitMinutes))
        ? Number(requestedWaitMinutes)
        : settings.waitMinutes;

      const order = await db.createOrder({
        source,
        platform,
        platformUserId,
        userId,
        customerName,
        customerUsername,
        phone,
        fulfillment,
        paymentMethod,
        requestedWaitMinutes: waitMinutes,
        comment,
        items,
        idempotencyKey,
      });

      const hydrated = order;
      const isLargeOrder =
        hydrated.source !== 'window' &&
        Number(hydrated.totalPriceRub || 0) >= Number(settings.largeOrderThresholdRub || 3000);
      if (!order.deduplicated) {
        broadcastOrderUpdate(hydrated, 'order:created');
        await dispatchNotifications(() =>
          notifications.notifyNewOrderToStaff({ ...hydrated, isLargeOrder }),
        );
      } else {
        hydrated.deduplicated = true;
      }
      return hydrated;
    },

    async placeWindowOrder({
      actorUser,
      customerName = 'Окно',
      phone = '',
      fulfillment = 'pickup',
      paymentMethod = 'cash',
      requestedWaitMinutes,
      comment = '',
      items = [],
      idempotencyKey = null,
    }) {
      const settings = await db.getShopSettings();
      const waitMinutes = [15, 30, 45].includes(Number(requestedWaitMinutes))
        ? Number(requestedWaitMinutes)
        : settings.waitMinutes;

      const order = await db.createOrder({
        source: 'window',
        platform: actorUser.platform,
        platformUserId: actorUser.platformUserId,
        userId: actorUser.id,
        customerName: customerName || 'Гость у окна',
        phone,
        fulfillment,
        paymentMethod,
        requestedWaitMinutes: waitMinutes,
        comment,
        items,
        idempotencyKey,
      });

      const hydrated = order;
      if (!order.deduplicated) {
        hub.broadcastToStaff('order:created', { order: hydrated });
        await dispatchNotifications(() => notifications.notifyNewOrderToStaff(hydrated));
      } else {
        hydrated.deduplicated = true;
      }
      return hydrated;
    },

    async createFakeTestOrder(actorUser) {
      const catalog = await db.getBootstrapCatalog();
      const availableDishes = catalog.menuItems.filter((item) => !item.inStopList);
      const pickedDish =
        availableDishes.find((item) => item.id === 'lyubo-kazachya') ||
        availableDishes[0] ||
        catalog.menuItems[0];

      const sampleAddons = catalog.addons
        .filter((addon) => !addon.inStopList && (addon.id === 'double-meat' || addon.id === 'cheese'))
        .slice(0, 2)
        .map((addon) => addon.id);

      const sampleExclusion = pickedDish?.removableIngredients?.[0]
        ? [pickedDish.removableIngredients[0]]
        : [];

      const settings = await db.getShopSettings();
      const order = await db.createOrder({
        source: Math.random() > 0.5 ? 'telegram' : 'max',
        platform: actorUser?.platform || 'web',
        platformUserId: actorUser?.platformUserId || 'test-customer',
        userId: actorUser?.id || null,
        customerName: 'Тест (Клиент)',
        phone: '+7 (999) 123-45-67',
        fulfillment: 'pickup',
        requestedWaitMinutes: settings.waitMinutes,
        comment: 'Тестовый онлайн-заказ для проверки кухни и склада',
        allowStopped: true,
        skipCustomerGuards: true,
        items: [
          {
            kind: 'shawarma',
            itemId: pickedDish.id,
            quantity: 1,
            addonIds: sampleAddons,
            removedIngredients: sampleExclusion,
          },
        ],
      });

      const hydrated = (await db.getOrderById(order.id)) || order;
      broadcastOrderUpdate(hydrated, 'order:created');
      await dispatchNotifications(() => notifications.notifyNewOrderToStaff(hydrated));
      return hydrated;
    },

    async acceptOrder(orderId) {
      const order = await db.acceptOrder(orderId);
      if (order._transitionedNow === false) {
        return order;
      }
      broadcastOrderUpdate(order, 'order:updated');
      await dispatchNotifications(() =>
        Promise.allSettled([
          notifications.notifyCustomerStatus(order, 'preparing'),
          notifications.syncStaffOrderMessages(order),
        ]),
      );
      return order;
    },

    async delayOrder(orderId, extraMinutes = 15) {
      const order = await db.delayOrder(orderId, extraMinutes);
      broadcastOrderUpdate(order, 'order:updated');
      await dispatchNotifications(() =>
        Promise.allSettled([
          notifications.notifyCustomerStatus(order, 'delayed'),
          notifications.syncStaffOrderMessages(order),
        ]),
      );
      return order;
    },

    async markOrderReady(orderId, options = {}) {
      const result = await db.markOrderReady(orderId, options);
      if (result.statusTransitionedNow === false && !result.inventoryDeductedNow) {
        return result;
      }
      broadcastOrderUpdate(result.order, 'order:updated');
      if (result.inventoryDeductedNow) {
        hub.broadcastToStaff('inventory:updated', { orderId: result.order.id });
      }
      await dispatchNotifications(() =>
        Promise.allSettled([
          notifications.notifyCustomerStatus(result.order, 'ready'),
          notifications.syncStaffOrderMessages(result.order),
          ...(result.triggeredLowStockAlerts?.length > 0 && notifications.notifyLowStockAlerts
            ? [notifications.notifyLowStockAlerts(result.triggeredLowStockAlerts)]
            : []),
        ]),
      );
      return result;
    },

    async issueOrder(orderId) {
      const order = await db.issueOrder(orderId);
      broadcastOrderUpdate(order, 'order:updated');
      await dispatchNotifications(() =>
        Promise.allSettled([
          notifications.notifyCustomerStatus(order, 'issued'),
          notifications.syncStaffOrderMessages(order),
        ]),
      );
      return order;
    },

    async cancelOrder(orderId, options = {}) {
      const order = await db.cancelOrder(orderId, options);
      broadcastOrderUpdate(order, 'order:updated');
      if (order.cancelStockAction === 'return' || order.cancelStockAction === 'writeoff') {
        hub.broadcastToStaff('inventory:updated', { orderId: order.id, mode: order.cancelStockAction });
      }
      await dispatchNotifications(() =>
        Promise.allSettled([
          notifications.notifyCustomerStatus(order, 'cancelled'),
          notifications.syncStaffOrderMessages(order),
        ]),
      );
      return order;
    },
  };
}
