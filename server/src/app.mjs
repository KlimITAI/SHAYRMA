import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { checkDataDirWritable, resolveEffectiveBotMode } from './config/env.mjs';
import { extractConfiguredSecrets } from './config/secrets.mjs';
import { createVersionResolver } from './config/version.mjs';
import { createDatabase } from './db/database.mjs';
import { attachAuthContext } from './middleware/auth.mjs';
import { gzipCompressionMiddleware, securityHeadersMiddleware } from './middleware/security.mjs';
import { createAdminRoutes } from './routes/adminRoutes.mjs';
import { createKitchenRoutes } from './routes/kitchenRoutes.mjs';
import { createPublicRoutes } from './routes/publicRoutes.mjs';
import { createBotUpdateHandler, createWebhookRoutes } from './routes/webhookRoutes.mjs';
import { createBackupService } from './services/backupService.mjs';
import { startBotWorkers } from './services/botRunner.mjs';
import { createNotificationService } from './services/notifications.mjs';
import { createOrderService } from './services/orderService.mjs';
import { createOrderWatchdog } from './services/orderWatchdog.mjs';
import { formatShopLocalStamp } from './services/shopSchedule.mjs';
import { createStockBlackBox } from './services/stockBlackBox.mjs';
import { createWsHub } from './ws/hub.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIST_DIR = path.resolve(__dirname, '../../frontend/dist');

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

function buildCorsOptionsDelegate(config) {
  const allowedOrigins = new Set();
  for (const candidate of [config.publicUrl, config.miniAppUrl, ...(config.allowedOrigins || [])]) {
    if (!candidate) continue;
    try {
      allowedOrigins.add(new URL(candidate).origin);
    } catch {
      // Ignore malformed env URL
    }
  }
  const extraDefaults = [
    'https://web.telegram.org',
    'https://telegram.org',
    'https://t.me',
    'https://max.ru',
    'https://web.max.ru',
    'https://dev.max.ru',
    'https://oneme.ru',
    'https://vk.com',
    'https://vk.ru',
  ];
  for (const o of extraDefaults) allowedOrigins.add(o);

  const allowedOriginPattern =
    /^https:\/\/[^/]+\.(telegram\.org|t\.me|max\.ru|oneme\.ru|vk\.ru|vk\.com|vk-apps\.com|mvk\.com|amvera\.tech|github\.io|loca\.lt|trycloudflare\.com)$/i;

  const allowedHeaders = [
    'Content-Type',
    'Authorization',
    'X-Idempotency-Key',
    'Idempotency-Key',
    'x-init-data',
    'x-platform',
    'x-max-init-data',
    'x-telegram-init-data',
    'X-Request-Id',
    'X-Requested-With',
    'bypass-tunnel-reminder',
  ];

  const isSameHostOrigin = (origin, req) => {
    const rawForwardedHost = req?.headers?.['x-forwarded-host'];
    const rawHost = Array.isArray(rawForwardedHost)
      ? rawForwardedHost[0]
      : String(rawForwardedHost || req?.headers?.host || '').split(',')[0].trim();
    if (!rawHost) return false;
    try {
      const parsedOrigin = new URL(origin);
      return parsedOrigin.host.toLowerCase() === rawHost.toLowerCase();
    } catch {
      return false;
    }
  };

  return (req, callback) => {
    const origin = req?.headers?.origin;
    const allowed =
      !origin ||
      config.devMode ||
      (origin !== 'null' &&
        (allowedOrigins.has(origin) ||
          allowedOriginPattern.test(origin) ||
          isSameHostOrigin(origin, req) ||
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)));

    if (!allowed) {
      console.warn(`[cors] Blocked unexpected origin: ${origin}`);
      return callback(null, { origin: false });
    }

    return callback(null, {
      origin: true,
      methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders,
      credentials: true,
      maxAge: 86400,
      optionsSuccessStatus: 204,
    });
  };
}

export async function createServerApp({
  server,
  config,
  fetchFn = globalThis.fetch,
  nowFn = () => new Date(),
  serveStatic = true,
  frontendDistDir = FRONTEND_DIST_DIR,
  onBeforeMount = null,
}) {
  const bootStartedAt = Date.now();
  const dataDir = config.dataDir || path.resolve(__dirname, '../../data');
  const writeCheck = checkDataDirWritable(dataDir);
  if (!writeCheck.ok) {
    console.error(`CRITICAL: Data directory "${dataDir}" is not writable: ${writeCheck.error}`);
  }
  if (
    process.platform !== 'win32' &&
    fs.existsSync('/data') &&
    String(config.databaseUrl || '').startsWith('file:') &&
    !String(config.databaseUrl).startsWith('file::memory:')
  ) {
    const resolvedDbFile = path.resolve(String(config.databaseUrl).replace(/^file:/i, ''));
    const resolvedDataRoot = path.resolve('/data');
    if (resolvedDbFile !== resolvedDataRoot && !resolvedDbFile.startsWith(`${resolvedDataRoot}${path.sep}`)) {
      console.error(
        `CRITICAL: SQLite database "${resolvedDbFile}" is outside persistent mount "/data" — data may be lost across restarts!`,
      );
    }
  }

  const versionResolver = createVersionResolver({ frontendDistDir, config, fetchFn });
  const buildInfo = versionResolver.readLocalBuildInfo();

  const blackBox = createStockBlackBox({
    dataDir,
    timezone: config.shop.timezone,
    buildVersion: buildInfo.version,
    secrets: extractConfiguredSecrets(config),
    nowFn,
  });

  console.log(
    `[boot] Opening database (${config.databaseUrl?.startsWith('postgres') ? 'postgres' : 'sqlite'}, dataWritable=${writeCheck.ok})...`,
  );
  const db = await createDatabase({
    databaseUrl: config.databaseUrl,
    adminIds: config.adminIds,
    shopConfig: config.shop,
    blackBox,
    nowFn,
  });
  console.log(`[boot] Database ready in ${Date.now() - bootStartedAt}ms`);

  const currentIngredients = await db.listIngredients();
  const startupCheck = blackBox.verifyStartupStockIntegrity(currentIngredients);

  const hub = createWsHub({ server, db, config });
  const notifications = createNotificationService({
    db,
    config,
    fetchFn,
    ...(config.botMode !== 'none' && config.notificationTimeoutMs
      ? { requestTimeoutMs: config.notificationTimeoutMs }
      : {}),
  });
  const backupService = createBackupService({
    db,
    dataDir,
    notifications,
    blackBox,
    backupChatId: config.backupChatId,
    timezone: config.shop.timezone,
    nowFn,
  });
  backupService.startDailySchedule();

  const orderWatchdog = createOrderWatchdog({
    db,
    hub,
    notifications,
    nowFn,
  });
  orderWatchdog.start();

  const orderService = createOrderService({
    db,
    hub,
    notifications,
    shopConfig: config.shop,
    awaitNotifications: false,
  });
  const maxBotContext = {
    appTarget: config.maxBotUsername || config.miniAppUrl || '',
    contactId: null,
  };
  const botHandler = createBotUpdateHandler({
    db,
    config,
    orderService,
    versionResolver,
    notifications,
    hub,
    maxBotContext,
    fetchFn,
    nowFn,
  });

  if (startupCheck.anomalyDetected) {
    const alertMsg =
      `🚨 ВНИМАНИЕ: При запуске обнаружен пустой/нулевой склад в БД, хотя в снимке от ${startupCheck.snapshot?.capturedAtLocal || ''} есть остатки!\n` +
      `Снимок latest.json защищён от перезаписи. Запустите scripts/restore-stock.mjs --apply или восстановите из админки.`;
    void notifications.notifyAdminsEvent(alertMsg);
    try {
      const buf = fs.readFileSync(startupCheck.latestPath);
      void notifications.sendDocumentToTelegramAdmins({
        filename: 'stock-latest-protected.json',
        buffer: buf,
        caption: '🚨 Защищённый снимок склада перед возможным обнулением',
      });
    } catch {
      // Non-fatal
    }
  } else if (!blackBox.readLatestSnapshot()) {
    await db.captureStockSnapshot('manual').catch(() => null);
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // CORS MUST run FIRST before security, compression, auth, rate-limiters, and routes so preflight & error responses carry CORS headers.
  app.use(cors(buildCorsOptionsDelegate(config)));
  app.use('/api', (req, res, next) => {
    if (req.method === 'OPTIONS') {
      return res.status(403).json({ error: 'CORS origin denied' });
    }
    return next();
  });
  app.use(securityHeadersMiddleware());
  app.use(gzipCompressionMiddleware());
  app.use(express.json({ limit: '2mb' }));
  app.use(attachAuthContext(db, config));

  let botWorkers = null;

  app.use('/api', (_req, res, next) => {
    setNoCacheHeaders(res);
    next();
  });

  app.use(
    '/api',
    createPublicRoutes({
      db,
      config,
      orderService,
      versionResolver,
      hub,
      notifications,
      blackBox,
      backupService,
      getBotRunnerStatus: () => (botWorkers ? botWorkers.getStatus() : null),
      dataWritable: writeCheck.ok,
      nowFn,
    }),
  );

  const kitchenRouter = createKitchenRoutes({ db, hub, orderService, nowFn });
  app.use('/api/kitchen', kitchenRouter);
  app.use('/api/kds', kitchenRouter);

  app.use(
    '/api/admin',
    createAdminRoutes({
      db,
      hub,
      orderService,
      notifications,
      blackBox,
      backupService,
      config,
    }),
  );
  app.use('/api/webhooks', createWebhookRoutes({ config, botHandler }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (serveStatic && fs.existsSync(frontendDistDir)) {
    const assetsPrefix = `${path.sep}assets${path.sep}`;
    app.use(
      express.static(frontendDistDir, {
        index: false,
        setHeaders(res, filePath) {
          const baseName = path.basename(filePath);
          if (baseName === 'index.html' || baseName === 'version.json') {
            setNoCacheHeaders(res);
            return;
          }
          if (filePath.includes(assetsPrefix)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    const indexHtmlPath = path.join(frontendDistDir, 'index.html');
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      setNoCacheHeaders(res);
      res.removeHeader('ETag');
      res.type('html');
      if (req.method === 'HEAD') {
        return res.status(200).end();
      }
      return res.end(fs.readFileSync(indexHtmlPath));
    });
  }

  app.use((err, _req, res, _next) => {
    const status =
      err?.statusCode ||
      err?.status ||
      (err?.type === 'entity.parse.failed' ? 400 : 400);
    if (err?.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    if (status >= 500 && blackBox) {
      blackBox.logError('HTTP_500', err);
    }
    res.status(status).json({ error: err?.message || 'Ошибка сервера' });
  });

  if (typeof onBeforeMount === 'function') {
    onBeforeMount();
  }
  server.on('request', app);

  const effectiveBotMode = resolveEffectiveBotMode(config);
  botWorkers = startBotWorkers({
    config,
    botHandler,
    maxBotContext,
    fetchFn,
    onBotStateChange: ({ platform, state, mode, detail }) => {
      if (effectiveBotMode === 'none') return;
      const label = platform === 'telegram' ? 'Telegram-бот' : 'MAX-бот';
      const text =
        state === 'down'
          ? `⚠️ ${label} потерял связь (${mode})${detail ? `: ${detail}` : ''}`
          : `✅ ${label} восстановил связь (${mode})`;
      void notifications.notifyAdminsEvent(text);
    },
  });

  console.log(
    `[startup] tz=${config.shop.timezone} db=${db.dialect} dataDirWritable=${writeCheck.ok} botMode=${effectiveBotMode} tg=${Boolean(config.telegramBotToken)} max=${Boolean(config.maxBotToken)} version=${buildInfo.version}`,
  );
  if (config.sessionSecret === 'lyubo-shaurma-dev-session-secret-change-me') {
    console.warn('[security] Default SESSION_SECRET is in use; configure a strong SESSION_SECRET in production.');
  }
  const startStamp = formatShopLocalStamp(nowFn(), config.shop.timezone);
  const startupNotice = `🟢 Сервер Любо-Шаурма запущен/перезапущен (${startStamp.localLabel}) · ${buildInfo.version}`;
  if (effectiveBotMode !== 'none' && (config.telegramBotToken || config.maxBotToken)) {
    void notifications.notifyAdminsEvent(startupNotice);
  }
  if (config.backupChatId && config.telegramBotToken) {
    void notifications.sendTelegramMessageToChat(config.backupChatId, startupNotice);
  }

  return {
    app,
    db,
    hub,
    blackBox,
    backupService,
    notifications,
    orderService,
    orderWatchdog,
    async runWatchdogTick() {
      return orderWatchdog.runTick();
    },
    async captureEmergencySnapshot(reason = 'error', errorContext = null) {
      try {
        const ingredients = await db.listIngredients();
        return blackBox.captureSnapshot({ reason, ingredients, errorContext });
      } catch (err) {
        blackBox.logError(`captureEmergencySnapshot:${reason}`, err);
        return null;
      }
    },
    async close() {
      orderWatchdog.stop();
      backupService.stop();
      botWorkers?.stop();
      hub.close();
      await notifications.drain(3500);
      try {
        const ingredients = await db.listIngredients();
        blackBox.captureSnapshot({ reason: 'shutdown', ingredients });
      } catch (err) {
        blackBox.logError('shutdownSnapshot', err);
      }
      await db.close();
    },
  };
}
