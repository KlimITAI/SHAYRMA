import crypto from 'node:crypto';
import { Router } from 'express';
import { verifyMaxInitData, verifyTelegramInitData } from '../auth/platformVerify.mjs';
import { signSessionToken } from '../auth/session.mjs';
import { requireAuth } from '../middleware/auth.mjs';
import { getShopScheduleState } from '../services/shopSchedule.mjs';

function timingSafeTextEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function createPublicRoutes({ db, config, orderService, versionResolver = null, nowFn = () => new Date() }) {
  const router = Router();
  const fallbackTs = String(config?.buildTimestamp || Date.now());

  router.get('/health', (_req, res) => {
    res.json({ ok: true, dialect: db.dialect, now: nowFn().toISOString() });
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
    const catalog = await db.getBootstrapCatalog();
    const schedule = getShopScheduleState(nowFn(), config.shop);
    res.json({
      ...catalog,
      schedule,
      me: req.authUser || null,
    });
  });

  router.post('/auth/session', async (req, res) => {
    const { platform = 'web', initData = '', webUserId = '', firstName = '' } = req.body || {};
    const normPlatform = String(platform).toLowerCase();

    let identity;
    if (normPlatform === 'telegram') {
      try {
        identity = verifyTelegramInitData(initData, config.telegramBotToken);
      } catch (err) {
        console.warn(`Auth session failed: platform=telegram reason=${err.message}`);
        return res.status(401).json({ error: err.message });
      }
    } else if (normPlatform === 'max') {
      try {
        identity = verifyMaxInitData(initData, config.maxBotToken);
      } catch (err) {
        console.warn(`Auth session failed: platform=max reason=${err.message}`);
        return res.status(401).json({ error: err.message });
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

  router.post('/auth/admin-login', async (req, res) => {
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

  router.post('/orders', requireAuth, async (req, res) => {
    const { phone = '', fulfillment = 'pickup', requestedWaitMinutes, comment = '', items = [] } =
      req.body || {};

    const order = await orderService.placeCustomerOrder({
      source: req.authUser.platform,
      platform: req.authUser.platform,
      platformUserId: req.authUser.platformUserId,
      userId: req.authUser.id,
      customerName: req.authUser.firstName,
      phone: phone || req.authUser.phone || '',
      fulfillment,
      requestedWaitMinutes,
      comment,
      items,
      now: nowFn(),
    });

    res.status(201).json({ order });
  });

  return router;
}
