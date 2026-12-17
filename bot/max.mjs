import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from './env.mjs';
import {
  buildMaxCommandsPayload,
  buildMaxWelcomePayload,
  extractMaxReplyTarget,
} from './maxLogic.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(__dirname);

const MAX_BOT_TOKEN = process.env.MAX_BOT_TOKEN;
const MAX_API_BASE = (process.env.MAX_API_BASE || 'https://platform-api.max.ru').replace(/\/+$/, '');
const MINI_APP_URL = process.env.MINI_APP_URL || 'https://klimitai.github.io/SHAYRMA/';

if (!MAX_BOT_TOKEN) {
  console.error('Missing MAX_BOT_TOKEN in bot/.env');
  process.exit(1);
}

async function maxCall(method, pathAndQuery, body) {
  const response = await fetch(`${MAX_API_BASE}${pathAndQuery}`, {
    method,
    headers: {
      Authorization: MAX_BOT_TOKEN,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    throw new Error(`MAX API ${method} ${pathAndQuery} failed (${response.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function setupMaxBot() {
  const me = await maxCall('GET', '/me');
  const appTarget = process.env.MAX_BOT_USERNAME || me.username || MINI_APP_URL;

  try {
    await maxCall('PATCH', '/me', { commands: buildMaxCommandsPayload() });
  } catch (error) {
    console.warn('Skipping PATCH /me commands:', error instanceof Error ? error.message : String(error));
  }

  console.log(`MAX Bot ready: @${me.username || me.user_id} (${me.name}) -> ${appTarget}`);
  return { appTarget, contactId: me?.user_id || null };
}

async function pollMaxUpdates({ appTarget, contactId }) {
  let marker = null;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const params = new URLSearchParams({
        timeout: '25',
        types: 'bot_started,message_created',
      });
      if (marker !== null && marker !== undefined) {
        params.set('marker', String(marker));
      }

      const result = await maxCall('GET', `/updates?${params.toString()}`);
      if (result?.marker !== undefined && result?.marker !== null) {
        marker = result.marker;
      }

      for (const update of result?.updates || []) {
        const target = extractMaxReplyTarget(update);
        if (!target) continue;
        const query = target.userId
          ? `user_id=${encodeURIComponent(String(target.userId))}`
          : `chat_id=${encodeURIComponent(String(target.chatId))}`;
        await maxCall(
          'POST',
          `/messages?${query}`,
          buildMaxWelcomePayload(appTarget, '', { contactId, fallbackLinkUrl: MINI_APP_URL }),
        );
      }
    } catch (error) {
      console.error('MAX polling error:', error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

const maxTarget = await setupMaxBot();
await pollMaxUpdates(maxTarget);
