import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

/**
 * Loads key=value pairs from .env files into process.env without overriding existing keys.
 */
export function loadServerEnv() {
  const candidates = [
    path.join(REPO_ROOT, '.env'),
    path.join(REPO_ROOT, 'server', '.env'),
    path.join(REPO_ROOT, 'bot', '.env'),
  ];

  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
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
}

/**
 * Parses ADMIN_IDS like "telegram:123456,telegram:@username,max:789012" into normalized keys Set.
 */
export function parseAdminIds(raw = '') {
  const set = new Set();
  for (const token of String(raw).split(',')) {
    const cleaned = token.trim();
    if (!cleaned) continue;
    const colon = cleaned.indexOf(':');
    if (colon === -1) continue;
    const platform = cleaned.slice(0, colon).trim().toLowerCase();
    const rawIdentifier = cleaned.slice(colon + 1).trim();
    const identifier = rawIdentifier.startsWith('@')
      ? `@${rawIdentifier.slice(1).toLowerCase()}`
      : rawIdentifier;
    if (platform && identifier && identifier !== '@') {
      set.add(`${platform}:${identifier}`);
    }
  }
  return set;
}

export function isSuperAdminId(adminIdsSet, platform, platformUserId, username = '') {
  if (!platform || !adminIdsSet) return false;
  const normPlatform = String(platform).toLowerCase();
  const normId = platformUserId !== undefined && platformUserId !== null ? String(platformUserId) : '';
  if (normId && adminIdsSet.has(`${normPlatform}:${normId}`)) {
    return true;
  }
  const cleanUser = String(username || '').trim().replace(/^@+/, '').toLowerCase();
  return Boolean(cleanUser && adminIdsSet.has(`${normPlatform}:@${cleanUser}`));
}

export function readServerConfig(env = process.env) {
  const port = Number.parseInt(env.PORT || '3001', 10) || 3001;
  const openHour = Number.parseInt(env.SHOP_OPEN_HOUR || '10', 10);
  const closeHour = Number.parseInt(env.SHOP_CLOSE_HOUR || '21', 10);
  const cutoffMinutes = Number.parseInt(env.ORDER_CUTOFF_MINUTES || '20', 10);
  const publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, '');
  const persistentDataDir =
    env.DATA_DIR || (fs.existsSync('/data') && process.platform !== 'win32' ? '/data' : '');
  const defaultDbPath = persistentDataDir
    ? path.join(persistentDataDir, 'lyubo.db')
    : path.join(REPO_ROOT, 'server', 'data', 'lyubo.db');

  return {
    port,
    databaseUrl: env.DATABASE_URL || `file:${defaultDbPath}`,
    sessionSecret: env.SESSION_SECRET || 'lyubo-shaurma-dev-session-secret-change-me',
    adminPasscode: env.ADMIN_PASSCODE || 'lyubo-admin',
    adminIds: parseAdminIds(env.ADMIN_IDS || ''),
    telegramBotToken: env.TELEGRAM_BOT_TOKEN || '',
    maxBotToken: env.MAX_BOT_TOKEN || '',
    maxBotUsername: env.MAX_BOT_USERNAME || '',
    maxApiBase: (env.MAX_API_BASE || 'https://platform-api.max.ru').replace(/\/+$/, ''),
    miniAppUrl: env.MINI_APP_URL || publicUrl || 'https://klimitai.github.io/SHAYRMA/',
    publicUrl,
    botWebhookSecret: env.BOT_WEBHOOK_SECRET || 'lyubo-webhook-secret',
    botMode: (env.BOT_MODE || 'polling').toLowerCase(),
    buildTimestamp: env.BUILD_TIMESTAMP || String(Date.now()),
    shop: {
      openHour: Number.isFinite(openHour) ? openHour : 10,
      closeHour: Number.isFinite(closeHour) ? closeHour : 21,
      cutoffMinutes: Number.isFinite(cutoffMinutes) ? cutoffMinutes : 20,
      timezone: env.SHOP_TIMEZONE || 'Asia/Novokuznetsk',
    },
  };
}
