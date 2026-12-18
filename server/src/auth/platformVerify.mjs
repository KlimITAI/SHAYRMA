import crypto from 'node:crypto';

const DEFAULT_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseStrictEntries(rawQuery) {
  const entries = [];
  for (const part of String(rawQuery || '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq === -1 ? part : part.slice(0, eq);
    const rawVal = eq === -1 ? '' : part.slice(eq + 1);
    entries.push([safeDecode(rawKey), safeDecode(rawVal)]);
  }
  return entries;
}

function normalizeInitDataLayers(rawInitData) {
  let working = String(rawInitData || '').trim().replace(/^#/, '');
  if (!working) return [];

  // Unwrap accidental hash wrapper like "WebAppData=...&WebAppPlatform=..." or "tgWebAppData=..."
  if (/^(?:WebAppData|tgWebAppData)=/i.test(working)) {
    const outer = new URLSearchParams(working);
    const unwrapped = outer.get('WebAppData') || outer.get('tgWebAppData');
    if (unwrapped) {
      working = unwrapped;
    }
  }

  const layers = [working];
  if (working.includes('%')) {
    const once = safeDecode(working);
    if (once !== working) {
      layers.push(once);
      if (once.includes('%')) {
        const twice = safeDecode(once);
        if (twice !== once) {
          layers.push(twice);
        }
      }
    }
  }

  const candidates = [];
  const seenKeys = new Set();
  for (const layer of layers) {
    const searchEntries = [...new URLSearchParams(layer).entries()];
    const strictEntries = parseStrictEntries(layer);
    for (const entries of [searchEntries, strictEntries]) {
      const hashEntry = entries.find(([k]) => k === 'hash');
      if (!hashEntry || !hashEntry[1]) continue;
      const providedHash = String(hashEntry[1]).trim();
      const checkEntries = entries.filter(([k]) => k !== 'hash');
      checkEntries.sort(([a], [b]) => a.localeCompare(b));
      const dataCheckString = checkEntries.map(([k, v]) => `${k}=${v}`).join('\n');
      const sigKey = `${providedHash}:${dataCheckString}`;
      if (!seenKeys.has(sigKey)) {
        seenKeys.add(sigKey);
        candidates.push({ entries, providedHash, dataCheckString });
      }
    }
  }
  return candidates;
}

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

  const candidates = normalizeInitDataLayers(rawInitData);
  if (candidates.length === 0) {
    throw new Error('Missing initData hash');
  }

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  let verifiedCandidate = null;
  for (const candidate of candidates) {
    const expectedHash = crypto
      .createHmac('sha256', secretKey)
      .update(candidate.dataCheckString)
      .digest('hex');
    const providedBuf = Buffer.from(candidate.providedHash, 'hex');
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (
      providedBuf.length === expectedBuf.length &&
      providedBuf.length > 0 &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      verifiedCandidate = candidate;
      break;
    }
  }

  if (!verifiedCandidate) {
    throw new Error('Invalid initData signature');
  }

  const paramMap = new Map(verifiedCandidate.entries);
  const rawAuthDate = Number.parseInt(paramMap.get('auth_date') || '0', 10);
  const authDate = rawAuthDate > 1e12 ? Math.floor(rawAuthDate / 1000) : rawAuthDate;
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0 || nowSeconds - authDate > maxAgeSeconds) {
    throw new Error('initData auth_date has expired');
  }

  let rawUser = paramMap.get('user');
  if (!rawUser) {
    throw new Error('Missing user object in initData');
  }
  if (typeof rawUser === 'string' && rawUser.trim().startsWith('%7B')) {
    rawUser = safeDecode(rawUser);
  }

  const parsedUser = JSON.parse(rawUser);
  if (!parsedUser || parsedUser.id === undefined || parsedUser.id === null) {
    throw new Error('Missing user.id in initData');
  }

  return {
    platformUserId: String(parsedUser.id),
    firstName: String(parsedUser.first_name || parsedUser.name || parsedUser.username || 'Гость'),
    username: parsedUser.username ? String(parsedUser.username) : '',
  };
}

export function verifyTelegramInitData(rawInitData, botToken, maxAgeSeconds) {
  return verifyWebAppInitData(rawInitData, botToken, maxAgeSeconds);
}

export function verifyMaxInitData(rawInitData, botToken, maxAgeSeconds) {
  return verifyWebAppInitData(rawInitData, botToken, maxAgeSeconds);
}
