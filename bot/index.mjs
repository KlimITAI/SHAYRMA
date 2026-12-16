import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCommandsPayload,
  buildMenuButtonPayload,
  buildWelcomePayload,
} from './botLogic.mjs';
import { loadDotEnv } from './env.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(__dirname);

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

const BOT_API_VERSION_TAG = String(Date.now());

async function setupBot() {
  // Retry transient TLS resets so the polling bot survives flaky tunnel startups.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const me = await tgCall('getMe', {});
      await tgCall('deleteWebhook', { drop_pending_updates: false });
      await tgCall('setMyCommands', buildCommandsPayload());
      await tgCall('setChatMenuButton', { menu_button: { type: 'default' } });
      console.log(`Bot ready: @${me.username} (${me.first_name}) -> ${MINI_APP_URL} (?v=${BOT_API_VERSION_TAG})`);
      return;
    } catch (error) {
      console.error('Setup error (retrying in 2s):', error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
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

        // Every entry path (/start or any text) routes straight to the Mini App with cache-busting timestamp
        await tgCall('sendMessage', buildWelcomePayload(message.chat.id, MINI_APP_URL, BOT_API_VERSION_TAG));
        await tgCall('setChatMenuButton', {
          chat_id: message.chat.id,
          ...buildMenuButtonPayload(MINI_APP_URL, BOT_API_VERSION_TAG),
        });
      }
    } catch (error) {
      console.error('Polling error:', error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

await setupBot();
await pollUpdates();
