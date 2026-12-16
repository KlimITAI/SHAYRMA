import { getShopScheduleState } from './shopSchedule.mjs';

function isValidPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function createOrderService({ db, hub, notifications, shopConfig }) {
  function broadcastOrderUpdate(order, event = 'order:updated') {
    hub.broadcastToStaff(event, { order });
    if (order.source !== 'window' && order.platform && order.platformUserId) {
      hub.sendToUser(order.platform, order.platformUserId, event, { order });
    }
  }

  return {
    async placeCustomerOrder({
      source,
      platform,
      platformUserId,
      userId = null,
      customerName = '',
      phone = '',
      fulfillment = 'pickup',
      requestedWaitMinutes,
      comment = '',
      items = [],
      now = new Date(),
    }) {
      const schedule = getShopScheduleState(now, shopConfig);
      if (!schedule.isAcceptingOnlineOrders) {
        const err = new Error(schedule.blockedReason || 'Онлайн-заказы сейчас закрыты');
        err.statusCode = 403;
        throw err;
      }

      if (source === 'web' && !isValidPhone(phone)) {
        const err = new Error('Для заказа из браузера укажите корректный номер телефона (от 10 цифр)');
        err.statusCode = 400;
        throw err;
      }

      const settings = await db.getShopSettings();
      const waitMinutes = [15, 30, 45].includes(Number(requestedWaitMinutes))
        ? Number(requestedWaitMinutes)
        : settings.waitMinutes;

      const order = await db.createOrder({
        source,
        platform,
        platformUserId,
        userId,
        customerName,
        phone,
        fulfillment,
        requestedWaitMinutes: waitMinutes,
        comment,
        items,
      });

      await notifications.notifyNewOrderToStaff(order);
      const refreshed = (await db.getOrderById(order.id)) || order;
      broadcastOrderUpdate(refreshed, 'order:created');
      return refreshed;
    },

    async placeWindowOrder({
      actorUser,
      customerName = 'Окно',
      phone = '',
      fulfillment = 'pickup',
      requestedWaitMinutes,
      comment = '',
      items = [],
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
        requestedWaitMinutes: waitMinutes,
        comment,
        items,
      });

      await notifications.notifyNewOrderToStaff(order);
      const refreshed = (await db.getOrderById(order.id)) || order;
      hub.broadcastToStaff('order:created', { order: refreshed });
      return refreshed;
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

      await notifications.notifyNewOrderToStaff(order);
      const refreshed = (await db.getOrderById(order.id)) || order;
      broadcastOrderUpdate(refreshed, 'order:created');
      return refreshed;
    },

    async acceptOrder(orderId) {
      const order = await db.acceptOrder(orderId);
      await notifications.notifyCustomerStatus(order, 'preparing');
      await notifications.syncStaffOrderMessages(order);
      broadcastOrderUpdate(order, 'order:updated');
      return order;
    },

    async delayOrder(orderId, extraMinutes = 15) {
      const order = await db.delayOrder(orderId, extraMinutes);
      await notifications.notifyCustomerStatus(order, 'delayed');
      await notifications.syncStaffOrderMessages(order);
      broadcastOrderUpdate(order, 'order:updated');
      return order;
    },

    async markOrderReady(orderId) {
      const result = await db.markOrderReady(orderId);
      await notifications.notifyCustomerStatus(result.order, 'ready');
      await notifications.syncStaffOrderMessages(result.order);
      broadcastOrderUpdate(result.order, 'order:updated');
      if (result.inventoryDeductedNow) {
        hub.broadcastToStaff('inventory:updated', { orderId: result.order.id });
      }
      return result;
    },

    async cancelOrder(orderId) {
      const order = await db.cancelOrder(orderId);
      await notifications.notifyCustomerStatus(order, 'cancelled');
      await notifications.syncStaffOrderMessages(order);
      broadcastOrderUpdate(order, 'order:updated');
      return order;
    },
  };
}
