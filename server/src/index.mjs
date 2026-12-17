import http from 'node:http';
import { createServerApp } from './app.mjs';
import { loadServerEnv, readServerConfig } from './config/env.mjs';

loadServerEnv();
const config = readServerConfig();

const server = http.createServer();
const runtime = await createServerApp({ server, config });

server.listen(config.port, '0.0.0.0', () => {
  console.log(`Lyubo-Shaurma server listening on http://127.0.0.1:${config.port} (${runtime.db.dialect})`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down cleanly...`);
  try {
    await runtime.close();
  } finally {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2500).unref();
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
