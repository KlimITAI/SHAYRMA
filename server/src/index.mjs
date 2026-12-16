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
