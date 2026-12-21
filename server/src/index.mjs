import http from 'node:http';

const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...args) => {
  const name = typeof warning === 'object' && warning ? warning.name : typeof args[0] === 'string' ? args[0] : '';
  const msg = typeof warning === 'string' ? warning : String(warning?.message || '');
  if (name === 'ExperimentalWarning' && /SQLite/i.test(msg)) {
    return;
  }
  return originalEmitWarning(warning, ...args);
};

const { createServerApp } = await import('./app.mjs');
const { loadServerEnv, readServerConfig } = await import('./config/env.mjs');
const { scrubSecrets } = await import('./config/secrets.mjs');

loadServerEnv();
const config = readServerConfig();

console.log(
  `[boot] Initializing Lyubo-Shaurma (pid=${process.pid}, node=${process.version}, port=${config.port}, dataDir=${config.dataDir})...`,
);

const server = http.createServer();
let runtime = null;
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
    if (runtime) {
      await runtime.close();
    }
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
  runtime?.blackBox?.logError('uncaughtException', err);
  if (runtime) {
    await runtime.captureEmergencySnapshot('error', scrubbed);
    await runtime.notifications
      ?.notifyAdminsEvent(`🚨 Критическая ошибка сервера (uncaughtException). Снимок склада сохранён.`)
      .catch(() => {});
  }
  process.exit(1);
});

process.on('unhandledRejection', async (reason) => {
  const scrubbed = scrubSecrets(reason);
  console.error('unhandledRejection:', scrubbed);
  runtime?.blackBox?.logError('unhandledRejection', reason);
  if (runtime) {
    await runtime.captureEmergencySnapshot('error', scrubbed);
  }
});

const bootStartedAt = Date.now();
const bootGateHandler = (_req, res) => {
  res.writeHead(503, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Retry-After': '5',
  });
  res.end(JSON.stringify({ ok: false, status: 'starting', dbStatus: 'booting' }));
};
server.on('request', bootGateHandler);
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(config.port, '0.0.0.0', () => {
    server.off('error', reject);
    resolve();
  });
});

const slowBootTimer = setInterval(() => {
  const elapsedSec = Math.round((Date.now() - bootStartedAt) / 1000);
  console.warn(`[boot] Still waiting on startup initialization (${elapsedSec}s elapsed)...`);
}, 15_000);
if (typeof slowBootTimer.unref === 'function') slowBootTimer.unref();

try {
  runtime = await createServerApp({
    server,
    config,
    onBeforeMount: () => server.off('request', bootGateHandler),
  });
} catch (err) {
  clearInterval(slowBootTimer);
  console.error('[boot] FATAL startup error:', scrubSecrets(err));
  process.exit(1);
}
clearInterval(slowBootTimer);
console.log(`Lyubo-Shaurma server ready on http://0.0.0.0:${config.port} (${runtime.db.dialect})`);
