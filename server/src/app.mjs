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
import { startBotWorkers } from './services/botRunner.mjs';
import { createNotificationService } from './services/notifications.mjs';
import { createOrderService } from './services/orderService.mjs';
import { createWsHub } from './ws/hub.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIST_DIR = path.resolve(__dirname, '../../frontend/dist');

export async function createServerApp({
  server,
  config,
  fetchFn = globalThis.fetch,
  nowFn = () => new Date(),
  serveStatic = true,
}) {
  const db = await createDatabase({
    databaseUrl: config.databaseUrl,
    adminIds: config.adminIds,
    shopConfig: config.shop,
  });

  const hub = createWsHub({ server, db, config });
  const notifications = createNotificationService({ db, config, fetchFn });
  const orderService = createOrderService({ db, hub, notifications, shopConfig: config.shop });
  const botHandler = createBotUpdateHandler({ db, config, orderService, fetchFn });

  const app = express();
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(attachAuthContext(db, config));

  app.use('/api', createPublicRoutes({ db, config, orderService, nowFn }));
  app.use('/api/kitchen', createKitchenRoutes({ db, hub, orderService }));
  app.use('/api/admin', createAdminRoutes({ db, hub, orderService }));
  app.use('/api/webhooks', createWebhookRoutes({ config, botHandler }));

  if (serveStatic && fs.existsSync(FRONTEND_DIST_DIR)) {
    app.use(express.static(FRONTEND_DIST_DIR));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        return next();
      }
      return res.sendFile(path.join(FRONTEND_DIST_DIR, 'index.html'));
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
