import http from 'node:http';
import { createServerApp } from './app.mjs';
import { loadServerEnv, readServerConfig } from './config/env.mjs';
import { scrubSecrets } from './config/secrets.mjs';

loadServerEnv();
const config = readServerConfig();

const server = http.createServer();
const runtime = await createServerApp({ server, config });

server.listen(config.port, '0.0.0.0', () => {
  console.log(`Lyubo-Shaurma server listening on http://127.0.0.1:${config.port} (${runtime.db.dialect})`);
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, starting ordered graceful shutdown...`);

  // Step 1: stop accepting new HTTP connections and allow in-flight requests up to 6s
  const httpClosed = new Promise((resolve) => {
    server.close(() => resolve());
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
    setTimeout(resolve, 6000).unref();
  });

  try {
    await Promise.race([httpClosed, new Promise((r) => setTimeout(r, 6000))]);
    await runtime.close();
    console.log('Graceful shutdown complete.');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', scrubSecrets(err));
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

process.on('uncaughtException', async (err) => {
  const scrubbed = scrubSecrets(err);
  console.error('uncaughtException:', scrubbed);
  runtime.blackBox?.logError('uncaughtException', err);
  await runtime.captureEmergencySnapshot('error', scrubbed);
  await runtime.notifications
    ?.notifyAdminsEvent(`🚨 Критическая ошибка сервера (uncaughtException). Снимок склада сохранён.`)
    .catch(() => {});
  process.exit(1);
});

process.on('unhandledRejection', async (reason) => {
  const scrubbed = scrubSecrets(reason);
  console.error('unhandledRejection:', scrubbed);
  runtime.blackBox?.logError('unhandledRejection', reason);
  await runtime.captureEmergencySnapshot('error', scrubbed);
});
