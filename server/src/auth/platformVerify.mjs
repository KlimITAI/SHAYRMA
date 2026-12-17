import crypto from 'node:crypto';

const DEFAULT_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

/**
 * Verifies WebApp initData signed using HMAC-SHA256("WebAppData", botToken)
 * shared by Telegram Mini Apps and MAX Mini Apps.
 */
function verifyWebAppInitData(rawInitData, botToken, maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS) {
  if (!botToken) {
    throw new Error('Bot token is not configured for signature verification');
  }
  if (!rawInitData || typeof rawInitData !== 'string') {
    throw new Error('Missing initData payload');
  }

  let params = new URLSearchParams(rawInitData);
  if (!params.get('hash') && rawInitData.includes('%')) {
    try {
      const decodedOnce = decodeURIComponent(rawInitData);
      const candidate = new URLSearchParams(decodedOnce);
      if (candidate.get('hash')) {
        params = candidate;
      }
    } catch {
      // Fall back to original params so normal Missing hash error is raised
    }
  }
  const providedHash = params.get('hash');
  if (!providedHash) {
    throw new Error('Missing initData hash');
  }

  const checkEntries = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    checkEntries.push([key, value]);
  }
  checkEntries.sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = checkEntries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const providedBuf = Buffer.from(providedHash, 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new Error('Invalid initData signature');
  }

  const authDate = Number.parseInt(params.get('auth_date') || '0', 10);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || nowSeconds - authDate > maxAgeSeconds) {
    throw new Error('initData auth_date has expired');
  }

  const rawUser = params.get('user');
  if (!rawUser) {
    throw new Error('Missing user object in initData');
  }

  const parsedUser = JSON.parse(rawUser);
  if (!parsedUser || parsedUser.id === undefined || parsedUser.id === null) {
    throw new Error('Missing user.id in initData');
  }

  return {
    platformUserId: String(parsedUser.id),
    firstName: String(parsedUser.first_name || parsedUser.username || 'Гость'),
    username: parsedUser.username ? String(parsedUser.username) : '',
  };
}

export function verifyTelegramInitData(rawInitData, botToken, maxAgeSeconds) {
  return verifyWebAppInitData(rawInitData, botToken, maxAgeSeconds);
}

export function verifyMaxInitData(rawInitData, botToken, maxAgeSeconds) {
  return verifyWebAppInitData(rawInitData, botToken, maxAgeSeconds);
}
