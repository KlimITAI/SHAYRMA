import crypto from 'node:crypto';

const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 30;

export function signSessionToken(payload, secret, ttlSeconds = DEFAULT_TTL_SECONDS) {
  const fullPayload = {
    userId: payload.userId,
    platform: payload.platform,
    platformUserId: String(payload.platformUserId),
    ...(payload.tokenId ? { tokenId: String(payload.tokenId) } : {}),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string') {
    throw new Error('Invalid session token');
  }
  const dot = token.indexOf('.');
  if (dot <= 0) {
    throw new Error('Invalid session token');
  }
  const body = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid session signature');
  }

  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Invalid session expired');
  }
  return parsed;
}
