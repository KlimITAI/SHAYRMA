import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCommandsPayload,
  buildMenuButtonPayload,
  buildWelcomePayload,
} from './botLogic.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const MINI_APP_URL = process.env.MINI_APP_URL;

if (!BOT_TOKEN) {
  console.error('Missing TELEGRAM_BOT_TOKEN');
  process.exit(1);
}
if (!MINI_APP_URL || !MINI_APP_URL.startsWith('https://')) {
  console.error('Missing or invalid HTTPS MINI_APP_URL');
  process.exit(1);
}

const API_BASE = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function tgCall(method, body) {
  const response = await fetch(`${API_BASE}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!data.ok) {
    throw new Error(`Telegram API error on ${method}: ${data.description || 'unknown'}`);
  }
  return data.result;
}

async function setupBot() {
  const me = await tgCall('getMe', {});
  await tgCall('deleteWebhook', { drop_pending_updates: false });
  await tgCall('setMyCommands', buildCommandsPayload());
  await tgCall('setChatMenuButton', buildMenuButtonPayload(MINI_APP_URL));
  console.log(`Bot ready: @${me.username} (${me.first_name}) -> ${MINI_APP_URL}`);
}

async function pollUpdates() {
  let offset = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const updates = await tgCall('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message'],
      });

      for (const update of updates) {
        offset = update.update_id + 1;
        const message = update.message;
        if (!message?.chat?.id) continue;

        // Every entry path (/start or any text) routes straight to the Mini App
        await tgCall('sendMessage', buildWelcomePayload(message.chat.id, MINI_APP_URL));
      }
    } catch (error) {
      console.error('Polling error:', error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

await setupBot();
await pollUpdates();
