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
 * Parses ADMIN_IDS / MAX_ADMIN_IDS like "telegram:123456,max:789012" or bare numeric IDs into a normalized Set.
 */
export function parseAdminIds(raw = '', defaultPlatform = '') {
  const set = new Set();
  for (const token of String(raw).split(',')) {
    const cleaned = token.trim();
    if (!cleaned) continue;
    const colon = cleaned.indexOf(':');
    if (colon === -1) {
      if (defaultPlatform) {
        const bare = cleaned.startsWith('@') ? `@${cleaned.slice(1).toLowerCase()}` : cleaned;
        if (bare && bare !== '@') {
          set.add(`${defaultPlatform}:${bare}`);
        }
      }
      continue;
    }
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

/**
 * Resolves the effective bot transport mode cleanly with automatic fallback when webhook prerequisites are absent.
 */
export function resolveEffectiveBotMode(config, requestedMode = config?.botMode) {
  const requested = String(requestedMode || 'polling').toLowerCase();
  if (requested === 'none') return 'none';
  if (requested === 'webhook') {
    const publicUrl = String(config?.publicUrl || '').trim();
    const secret = String(config?.botWebhookSecret || '').trim();
    if (/^https:\/\//i.test(publicUrl) && secret && secret !== 'lyubo-webhook-secret') {
      return 'webhook';
    }
    if (/^https:\/\//i.test(publicUrl) && secret) {
      return 'webhook';
    }
    return 'polling';
  }
  return 'polling';
}

/**
 * Checks whether the configured runtime data directory exists and is writable.
 */
export function checkDataDirWritable(dataDir) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const probePath = path.join(dataDir, `.write-probe-${process.pid}.tmp`);
    fs.writeFileSync(probePath, 'ok', 'utf8');
    fs.unlinkSync(probePath);
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function readServerConfig(env = process.env) {
  const port = Number.parseInt(env.PORT || '3001', 10) || 3001;
  const openHour = Number.parseInt(env.SHOP_OPEN_HOUR || '10', 10);
  const closeHour = Number.parseInt(env.SHOP_CLOSE_HOUR || '21', 10);
  const cutoffMinutes = Number.parseInt(env.ORDER_CUTOFF_MINUTES || '20', 10);
  const publicUrl = (env.APP_URL || env.PUBLIC_URL || '').replace(/\/+$/, '');
  const hasLinuxDataMount = fs.existsSync('/data') && process.platform !== 'win32';
  const dataDir = path.resolve(env.DATA_DIR || (hasLinuxDataMount ? '/data' : path.join(REPO_ROOT, 'data')));
  const defaultDbPath = hasLinuxDataMount
    ? path.join(dataDir, 'lyubo.db')
    : path.join(REPO_ROOT, 'server', 'data', 'lyubo.db');

  const mergedAdmins = parseAdminIds(env.ADMIN_IDS || '');
  for (const key of parseAdminIds(env.MAX_ADMIN_IDS || '', 'max')) {
    mergedAdmins.add(key);
  }

  const webhookSecret = env.BOT_WEBHOOK_SECRET || 'lyubo-webhook-secret';

  const defaultBotMode =
    hasLinuxDataMount && /^https:\/\//i.test(publicUrl) && webhookSecret !== 'lyubo-webhook-secret'
      ? 'webhook'
      : 'polling';

  return {
    port,
    dataDir,
    databaseUrl: env.DATABASE_URL || `file:${defaultDbPath}`,
    sessionSecret: env.SESSION_SECRET || 'lyubo-shaurma-dev-session-secret-change-me',
    adminPasscode: env.ADMIN_PASSCODE || 'lyubo-admin',
    adminIds: mergedAdmins,
    telegramBotToken: env.TELEGRAM_BOT_TOKEN || '',
    telegramBotUsername: String(env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@+/, ''),
    maxBotToken: env.MAX_BOT_TOKEN || '',
    maxBotUsername: String(env.MAX_BOT_USERNAME || '').trim().replace(/^@+/, ''),
    backupChatId: String(env.BACKUP_CHAT_ID || '').trim(),
    maxApiBase: (env.MAX_API_BASE || 'https://platform-api.max.ru').replace(/\/+$/, ''),
    miniAppUrl: env.MINI_APP_URL || publicUrl || 'https://klimitai.github.io/SHAYRMA/',
    publicUrl,
    botWebhookSecret: webhookSecret,
    telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET || webhookSecret,
    maxWebhookSecret: env.MAX_WEBHOOK_SECRET || webhookSecret,
    botMode: (env.BOT_MODE || defaultBotMode).toLowerCase(),
    telegramBotMode: env.TELEGRAM_BOT_MODE ? env.TELEGRAM_BOT_MODE.toLowerCase() : '',
    maxBotMode: env.MAX_BOT_MODE ? env.MAX_BOT_MODE.toLowerCase() : '',
    allowedOrigins: String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    devMode: env.DEV_MODE === 'true',
    buildTimestamp: env.BUILD_TIMESTAMP || String(Date.now()),
    notificationTimeoutMs: Number.parseInt(env.NOTIFICATION_TIMEOUT_MS || '9000', 10) || 9000,
    shop: {
      openHour: Number.isFinite(openHour) ? openHour : 10,
      closeHour: Number.isFinite(closeHour) ? closeHour : 21,
      cutoffMinutes: Number.isFinite(cutoffMinutes) ? cutoffMinutes : 20,
      timezone: env.APP_TIMEZONE || env.SHOP_TIMEZONE || 'Asia/Novokuznetsk',
    },
  };
}
