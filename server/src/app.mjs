import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { createDatabase } from './db/database.mjs';
import { attachAuthContext } from './middleware/auth.mjs';
import { createAdminRoutes } from './routes/adminRoutes.mjs';
import { createKitchenRoutes } from './routes/kitchenRoutes.mjs';
import { createPublicRoutes } from './routes/publicRoutes.mjs';
import { createBotUpdateHandler, createWebhookRoutes } from './routes/webhookRoutes.mjs';
import { createVersionResolver } from './config/version.mjs';
import { startBotWorkers } from './services/botRunner.mjs';
import { createNotificationService } from './services/notifications.mjs';
import { createOrderService } from './services/orderService.mjs';
import { createWsHub } from './ws/hub.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIST_DIR = path.resolve(__dirname, '../../frontend/dist');

function setNoCacheHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

export async function createServerApp({
  server,
  config,
  fetchFn = globalThis.fetch,
  nowFn = () => new Date(),
  serveStatic = true,
  frontendDistDir = FRONTEND_DIST_DIR,
}) {
  const db = await createDatabase({
    databaseUrl: config.databaseUrl,
    adminIds: config.adminIds,
    shopConfig: config.shop,
  });

  const versionResolver = createVersionResolver({ frontendDistDir, config, fetchFn });
  const hub = createWsHub({ server, db, config });
  const notifications = createNotificationService({ db, config, fetchFn });
  const orderService = createOrderService({
    db,
    hub,
    notifications,
    shopConfig: config.shop,
    awaitNotifications: false,
  });
  const botHandler = createBotUpdateHandler({ db, config, orderService, versionResolver, fetchFn });

  const app = express();
  app.set('trust proxy', 1);
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(attachAuthContext(db, config));

  app.use('/api', (_req, res, next) => {
    setNoCacheHeaders(res);
    next();
  });

  app.use('/api', createPublicRoutes({ db, config, orderService, versionResolver, nowFn }));
  app.use('/api/kitchen', createKitchenRoutes({ db, hub, orderService }));
  app.use('/api/admin', createAdminRoutes({ db, hub, orderService, notifications }));
  app.use('/api/webhooks', createWebhookRoutes({ config, botHandler }));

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
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      setNoCacheHeaders(res);
      res.removeHeader('ETag');
      res.type('html');
      return res.end(fs.readFileSync(indexHtmlPath));
    });
  }

  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || 400;
    res.status(status).json({ error: err?.message || 'Ошибка сервера' });
  });

  server.on('request', app);

  const botWorkers = startBotWorkers({ config, botHandler, fetchFn });

  return {
    app,
    db,
    hub,
    orderService,
    async close() {
      botWorkers.stop();
      hub.close();
      await db.close();
    },
  };
}
