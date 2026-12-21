import crypto from 'node:crypto';
import { Router } from 'express';
import { verifyMaxInitData, verifyTelegramInitData } from '../auth/platformVerify.mjs';
import { signSessionToken } from '../auth/session.mjs';
import { scrubSecrets } from '../config/secrets.mjs';
import { requireAuth } from '../middleware/auth.mjs';
import { createRateLimiter } from '../middleware/security.mjs';
import { getShopScheduleState } from '../services/shopSchedule.mjs';

function timingSafeTextEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function createPublicRoutes({
  db,
  config,
  orderService,
  versionResolver = null,
  hub = null,
  notifications = null,
  blackBox = null,
  backupService = null,
  getBotRunnerStatus = null,
  dataWritable = true,
  nowFn = () => new Date(),
}) {
  const router = Router();
  const fallbackTs = String(config?.buildTimestamp || Date.now());

  const authRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });
  const orderRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 25,
    message: 'Слишком частая отправка заказов, подождите немного',
  });
  const clientErrorLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 20 });

  router.get('/health', async (_req, res) => {
    const currentNow = nowFn();
    let dbOk = false;
    let pauseState = { onlinePaused: false, onlinePausedUntil: null };
    try {
      dbOk = await db.ping();
      if (dbOk && db.getOnlinePauseFastState) {
        pauseState = await db.getOnlinePauseFastState(currentNow).catch(() => pauseState);
      }
    } catch {
      dbOk = false;
    }

    const versionInfo = versionResolver?.getCachedVersionInfo
      ? versionResolver.getCachedVersionInfo()
      : { version: `v.1.0.${fallbackTs}` };
    const wsStats = hub?.getStats ? hub.getStats() : { totalClients: 0, kdsClients: 0 };
    const notifyStats = notifications?.getStats ? notifications.getStats() : {};
    const boxStats = blackBox?.getStats ? blackBox.getStats({ light: true }) : {};
    const backupStats = backupService?.getStats ? backupService.getStats({ light: true }) : {};
    const botStatus = getBotRunnerStatus ? getBotRunnerStatus() : null;
    const uptimeSeconds = Math.round(process.uptime());

    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      db: dbOk ? 'ok' : 'error',
      dbStatus: dbOk ? 'ok' : 'error',
      dialect: db.dialect,
      uptime: uptimeSeconds,
      uptimeSeconds,
      onlinePaused: Boolean(pauseState.onlinePaused),
      onlinePausedUntil: pauseState.onlinePausedUntil || null,
      version: versionInfo?.version || `v.1.0.${fallbackTs}`,
      timezone: config.shop.timezone,
      botMode: botStatus?.effectiveMode || config.botMode,
      telegramBot: botStatus?.telegram
        ? {
            configured: botStatus.telegram.configured,
            connected: botStatus.telegram.connected,
            mode: botStatus.telegram.mode,
            lastError: botStatus.telegram.lastError || null,
          }
        : { configured: Boolean(config.telegramBotToken) },
      maxBot: botStatus?.max
        ? {
            configured: botStatus.max.configured,
            connected: botStatus.max.connected,
            mode: botStatus.max.mode,
            lastError: botStatus.max.lastError || null,
          }
        : { configured: Boolean(config.maxBotToken) },
      wsClients: wsStats.totalClients,
      kdsClients: wsStats.kdsClients,
      notificationQueueDepth: notifyStats.queueDepth ?? 0,
      notifications: {
        queueDepth: notifyStats.queueDepth ?? 0,
        telegramLastOkAt: notifyStats.telegramLastOkAt || null,
        telegramLastError: notifyStats.telegramLastError || null,
        maxLastOkAt: notifyStats.maxLastOkAt || null,
        maxLastError: notifyStats.maxLastError || null,
      },
      memoryRssMb: Math.round(process.memoryUsage().rss / 1_048_576),
      lastSnapshotAt: boxStats.lastSnapshotAt || null,
      stockProtectionActive: Boolean(boxStats.latestProtectedFromZeroOverwrite),
      lastBackupAt: backupStats.lastBackupAt || null,
      lastExternalBackupAt: backupStats.lastExternalBackupAt || null,
      dataWritable: Boolean(dataWritable),
      now: currentNow.toISOString(),
    });
  });

  router.get('/version', async (_req, res) => {
    const info = versionResolver
      ? await versionResolver.getActiveVersionInfo()
      : { version: `v.1.0.${fallbackTs}`, buildTimestamp: fallbackTs };
    res.json({
      version: info.version,
      buildTimestamp: info.buildTimestamp,
      serverTime: nowFn().toISOString(),
    });
  });

  router.get('/bootstrap', async (req, res) => {
    const [catalog, versionInfo] = await Promise.all([
      db.getBootstrapCatalog(),
      versionResolver?.getActiveVersionInfo
        ? versionResolver.getActiveVersionInfo().catch(() => null)
        : Promise.resolve(null),
    ]);
    const schedule = getShopScheduleState(nowFn(), config.shop);
    res.json({
      ...catalog,
      schedule,
      me: req.authUser || null,
      version: versionInfo?.version || `v.1.0.${fallbackTs}`,
      buildTimestamp: versionInfo?.buildTimestamp || fallbackTs,
    });
  });

  router.post('/client-error', clientErrorLimiter, (req, res) => {
    const { message = '', source = '', stack = '', version = '', platform = 'web' } = req.body || {};
    const sanitized = scrubSecrets({
      platform: String(platform || 'web').slice(0, 20),
      version: String(version || '').slice(0, 40),
      source: String(source || '').slice(0, 120),
      message: String(message || '').slice(0, 400),
      stack: String(stack || '').slice(0, 600),
    });
    if (blackBox) {
      blackBox.logError('CLIENT_TELEMETRY', sanitized);
    }
    res.status(204).end();
  });

  router.post('/auth/session', authRateLimiter, async (req, res) => {
    const { platform = 'web', initData = '', webUserId = '', firstName = '' } = req.body || {};
    const normPlatform = String(platform).toLowerCase();

    let identity;
    if (normPlatform === 'telegram') {
      try {
        identity = verifyTelegramInitData(initData, config.telegramBotToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Telegram auth error';
        console.warn(`Auth session failed: platform=telegram reason=${scrubSecrets(msg)}`);
        return res.status(401).json({ error: `Ошибка авторизации Telegram: ${msg}` });
      }
    } else if (normPlatform === 'max') {
      try {
        identity = verifyMaxInitData(initData, config.maxBotToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MAX auth error';
        console.warn(`Auth session failed: platform=max reason=${scrubSecrets(msg)}`);
        return res.status(401).json({ error: `Ошибка авторизации MAX: ${msg}` });
      }
    } else {
      const safeId = String(webUserId || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      identity = {
        platformUserId: safeId || crypto.randomUUID(),
        firstName: String(firstName || 'Гость сайта').slice(0, 80),
        username: '',
      };
    }

    const user = await db.upsertPlatformUser({
      platform: normPlatform === 'telegram' || normPlatform === 'max' ? normPlatform : 'web',
      platformUserId: identity.platformUserId,
      firstName: identity.firstName,
      username: identity.username,
    });

    console.log(`Auth session: platform=${user.platform} user=${user.platformUserId} role=${user.role}`);

    const token = signSessionToken(
      {
        userId: user.id,
        platform: user.platform,
        platformUserId: user.platformUserId,
      },
      config.sessionSecret,
    );

    return res.json({ token, user });
  });

  router.post('/auth/admin-login', authRateLimiter, async (req, res) => {
    const { passcode = '', firstName = 'Владелец (Web)' } = req.body || {};
    if (!config.adminPasscode || !timingSafeTextEqual(passcode, config.adminPasscode)) {
      return res.status(401).json({ error: 'Неверный пароль администратора' });
    }

    const targetPlatform = req.authUser?.platform || 'web';
    const targetUserId = req.authUser?.platformUserId || 'web-admin';
    const targetName = req.authUser?.firstName || firstName;

    const user = await db.upsertStaffMember({
      platform: targetPlatform,
      platformUserId: targetUserId,
      firstName: targetName,
      role: 'admin',
    });
    hub?.syncUserSession?.(user);

    const token = signSessionToken(
      {
        userId: user.id,
        platform: user.platform,
        platformUserId: user.platformUserId,
      },
      config.sessionSecret,
    );

    return res.json({ token, user });
  });

  router.get('/orders/my', requireAuth, async (req, res) => {
    const orders = await db.listOrdersForUser({
      platform: req.authUser.platform,
      platformUserId: req.authUser.platformUserId,
    });
    res.json({ orders });
  });

  router.post('/orders', requireAuth, orderRateLimiter, async (req, res) => {
    const {
      customerName = '',
      phone = '',
      fulfillment = 'pickup',
      paymentMethod = 'cash',
      requestedWaitMinutes,
      comment = '',
      items = [],
      idempotencyKey = null,
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
      return res.status(400).json({ error: 'Корзина пуста или превышает допустимый размер' });
    }
    for (const line of items) {
      const qty = Number(line?.quantity ?? 1);
      if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
        return res.status(400).json({ error: 'Количество позиции должно быть от 1 до 50' });
      }
    }

    const cleanName = String(customerName || '').trim().slice(0, 80);
    const resolvedIdemKey = idempotencyKey || req.get('x-idempotency-key') || null;
    const order = await orderService.placeCustomerOrder({
      source: req.authUser.platform,
      platform: req.authUser.platform,
      platformUserId: req.authUser.platformUserId,
      userId: req.authUser.id,
      customerName: cleanName || req.authUser.savedName || req.authUser.firstName,
      phone: phone || req.authUser.phone || '',
      fulfillment,
      paymentMethod,
      requestedWaitMinutes,
      comment: String(comment || '').slice(0, 300),
      items,
      idempotencyKey: resolvedIdemKey,
      now: nowFn(),
    });

    return res.status(order.deduplicated ? 200 : 201).json({ order, deduplicated: Boolean(order.deduplicated) });
  });

  return router;
}
