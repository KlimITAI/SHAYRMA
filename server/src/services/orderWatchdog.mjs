/**
 * Background watchdog that alerts on unaccepted online orders (> 5m), auto-archives stale ready orders (> 4h),
 * and notifies connected storefronts as soon as a timed pause expires.
 */
export function createOrderWatchdog({
  db,
  hub,
  notifications = null,
  intervalMs = 60_000,
  nowFn = () => new Date(),
}) {
  let timer = null;
  let inFlight = null;

  async function runTick() {
    if (inFlight) return inFlight;

    inFlight = (async () => {
      const now = nowFn();
      const summary = {
        pauseCleared: false,
        overdueCount: 0,
        archivedCount: 0,
      };

      const expiredPause = await db.clearExpiredOnlinePause(now).catch(() => ({ cleared: false }));
      if (expiredPause?.cleared && expiredPause.settings) {
        summary.pauseCleared = true;
        hub.broadcastAll('settings:updated', { settings: expiredPause.settings });
      }

      const overdueOrders = await db.claimOverduePendingOrders({ olderThanMinutes: 5, now }).catch(() => []);
      summary.overdueCount = overdueOrders.length;
      for (const order of overdueOrders) {
        hub.broadcastToStaff('order:overdue', { order });
        if (notifications) {
          void notifications.notifyAdminsEvent(
            `⚠️ Заказ №${order.orderNumber} висит непринятым уже больше 5 минут!`,
          );
        }
      }

      const archivedOrders = await db.autoArchiveStaleReadyOrders({ olderThanHours: 4, now }).catch(() => []);
      summary.archivedCount = archivedOrders.length;
      for (const order of archivedOrders) {
        hub.broadcastToStaff('order:updated', { order });
        if (order.source !== 'window' && order.platform && order.platformUserId) {
          hub.sendToUser(order.platform, order.platformUserId, 'order:updated', { order });
        }
      }

      return summary;
    })().finally(() => {
      inFlight = null;
    });

    return inFlight;
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      void runTick().catch(() => undefined);
    }, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    runTick,
  };
}
