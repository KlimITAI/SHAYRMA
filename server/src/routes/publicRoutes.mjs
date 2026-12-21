import crypto from 'node:crypto';
import { Router } from 'express';
import { verifyMaxInitData, verifyTelegramInitData } from '../auth/platformVerify.mjs';
import { signSessionToken } from '../auth/session.mjs';
import { DEVELOPER_META } from '../config/developer.mjs';
import { scrubSecrets } from '../config/secrets.mjs';
import { SESSION_COOKIE_NAME, requireAuth } from '../middleware/auth.mjs';
import { createRateLimiter } from '../middleware/security.mjs';
import { getShopScheduleState } from '../services/shopSchedule.mjs';

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

function isHttpsRequest(req) {
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req?.secure || xfProto === 'https');
}

function setSessionCookie(req, res, token) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

async function issuePersistentSession({ req, res, db, config, user, nowFn }) {
  let tokenId = null;
  if (typeof db.createAuthSession === 'function') {
    const created = await db.createAuthSession({
      userId: user.id,
      platform: user.platform,
      platformUserId: user.platformUserId,
      username: user.username || '',
      firstName: user.firstName || '',
      ttlSeconds: SESSION_TTL_SECONDS,
      now: nowFn(),
    });
    tokenId = created.tokenId;
  }
  const token = signSessionToken(
    {
      userId: user.id,
      platform: user.platform,
      platformUserId: user.platformUserId,
      ...(tokenId ? { tokenId } : {}),
    },
    config.sessionSecret,
    SESSION_TTL_SECONDS,
  );
  setSessionCookie(req, res, token);
  return token;
}

function normalizeBotHandle(rawValue = '') {
  const clean = String(rawValue || '').trim();
  if (!clean || /^https?:\/\//i.test(clean)) return '';
  return clean.replace(/^@+/, '');
}

function resolveBotLinks(config, getBotRunnerStatus) {
  const runner = typeof getBotRunnerStatus === 'function' ? getBotRunnerStatus() : null;
  const telegramUsername = normalizeBotHandle(
    runner?.telegram?.username || config?.telegramBotUsername || '',
  );
  const maxUsername = normalizeBotHandle(
    runner?.max?.username || config?.maxBotUsername || '',
  );
  return { telegramUsername, maxUsername };
}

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
  const authCodeRateLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 20,
    message: 'Слишком много попыток ввода кода, попробуйте чуть позже',
  });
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
      developer: DEVELOPER_META.label,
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
      developer: DEVELOPER_META.label,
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
    const botLinks = resolveBotLinks(config, getBotRunnerStatus);
    res.json({
      ...catalog,
      schedule,
      me: req.authUser || null,
      botLinks,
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

  router.post('/auth/challenge', authRateLimiter, async (req, res) => {
    const requestedPlatform = String(req.body?.platform || '').toLowerCase();
    const challenge = await db.createAuthChallenge({
      platform: requestedPlatform === 'max' || requestedPlatform === 'telegram' ? requestedPlatform : '',
      now: nowFn(),
    });
    const { telegramUsername, maxUsername } = resolveBotLinks(config, getBotRunnerStatus);
    res.json({
      challengeId: challenge.challengeId,
      expiresAt: challenge.expiresAt,
      telegramUsername,
      maxUsername,
      telegramDeepLink: telegramUsername
        ? `https://t.me/${encodeURIComponent(telegramUsername)}?start=auth_${challenge.challengeId}`
        : '',
      maxDeepLink: maxUsername
        ? `https://max.ru/${encodeURIComponent(maxUsername)}?start=auth_${challenge.challengeId}`
        : '',
    });
  });

  router.post('/auth/code/verify', authCodeRateLimiter, async (req, res) => {
    const { platform = '', code = '', challengeId = '', platformUserId = '' } = req.body || {};
    const result = await db.verifyAndConsumeLoginCode({
      platform,
      code,
      challengeId,
      platformUserId,
      now: nowFn(),
    });
    if (!result.ok) {
      return res.status(result.statusCode || 401).json({
        error: result.error,
        remainingAttempts: result.remainingAttempts,
        exhausted: Boolean(result.exhausted),
        expired: Boolean(result.expired),
      });
    }

    const token = await issuePersistentSession({
      req,
      res,
      db,
      config,
      user: result.user,
      nowFn,
    });
    console.log(
      `Auth OTP verified: platform=${result.user.platform} user=${result.user.platformUserId} role=${result.user.role}`,
    );
    return res.json({ token, user: result.user });
  });

  router.post('/auth/logout', async (req, res) => {
    if (req.authTokenId && typeof db.revokeAuthSession === 'function') {
      await db.revokeAuthSession(req.authTokenId, nowFn()).catch(() => false);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.post('/auth/session', authRateLimiter, async (req, res) => {
    const { platform = 'web', initData = '' } = req.body || {};
    const normPlatform = String(platform).toLowerCase();

    let identity;
    if (normPlatform === 'telegram') {
      try {
        identity = verifyTelegramInitData(initData, config.telegramBotToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Telegram auth error';
        console.log(`Auth session failed: platform=telegram reason=${scrubSecrets(msg)}`);
        return res.status(401).json({
          error: `Ошибка авторизации Telegram: ${msg}`,
          fallbackToCode: true,
        });
      }
    } else if (normPlatform === 'max') {
      try {
        identity = verifyMaxInitData(initData, config.maxBotToken);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MAX auth error';
        console.log(`Auth session failed: platform=max reason=${scrubSecrets(msg)}`);
        return res.status(401).json({
          error: `Ошибка авторизации MAX: ${msg}`,
          fallbackToCode: true,
        });
      }
    } else {
      return res.status(401).json({
        error: 'Для входа в браузере подтвердите аккаунт кодом через Telegram или MAX',
        fallbackToCode: true,
      });
    }

    const user = await db.upsertPlatformUser({
      platform: normPlatform,
      platformUserId: identity.platformUserId,
      firstName: identity.firstName,
      username: identity.username,
    });

    console.log(`Auth session: platform=${user.platform} user=${user.platformUserId} role=${user.role}`);

    const token = await issuePersistentSession({ req, res, db, config, user, nowFn });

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

    const token = await issuePersistentSession({ req, res, db, config, user, nowFn });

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
    if (req.authUser.platform !== 'telegram' && req.authUser.platform !== 'max') {
      return res.status(401).json({
        error: 'Для оформления заказа подтвердите аккаунт через Telegram или MAX',
      });
    }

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
      customerUsername: req.authUser.username || '',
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
