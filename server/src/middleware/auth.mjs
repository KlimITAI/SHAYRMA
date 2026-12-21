import { verifySessionToken } from '../auth/session.mjs';

export const SESSION_COOKIE_NAME = 'lyubo_session';

export function extractCookieToken(req, cookieName = SESSION_COOKIE_NAME) {
  const raw = req?.headers?.cookie;
  if (!raw || typeof raw !== 'string') return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name !== cookieName) continue;
    const val = part.slice(idx + 1).trim();
    if (!val) return null;
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  }
  return null;
}

export function extractBearerToken(req) {
  const header = req.headers?.authorization || '';
  if (header.startsWith('Bearer ')) {
    const tok = header.slice(7).trim();
    if (tok) return tok;
  }
  return null;
}

export function extractAuthToken(req) {
  return extractBearerToken(req) || extractCookieToken(req);
}

export function attachAuthContext(db, config) {
  return async (req, _res, next) => {
    try {
      const token = extractAuthToken(req);
      if (!token) {
        req.authUser = null;
        req.authTokenId = null;
        return next();
      }
      const payload = verifySessionToken(token, config.sessionSecret);
      if (payload.tokenId && typeof db.getActiveAuthSession === 'function') {
        const activeSession = await db.getActiveAuthSession(payload.tokenId);
        req.authUser = activeSession?.user || null;
        req.authTokenId = activeSession ? activeSession.tokenId : null;
        return next();
      }
      const user = await db.getUserById(payload.userId);
      req.authUser = user || null;
      req.authTokenId = null;
      return next();
    } catch {
      req.authUser = null;
      req.authTokenId = null;
      return next();
    }
  };
}

export function requireAuth(req, res, next) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Требуется авторизация сессии' });
  }
  return next();
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Требуется авторизация' });
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      return res.status(403).json({ error: 'Недостаточно прав доступа' });
    }
    return next();
  };
}
