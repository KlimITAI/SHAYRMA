import { verifySessionToken } from '../auth/session.mjs';

export function extractBearerToken(req) {
  const header = req.headers?.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function attachAuthContext(db, config) {
  return async (req, _res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        req.authUser = null;
        return next();
      }
      const payload = verifySessionToken(token, config.sessionSecret);
      const user = await db.getUserById(payload.userId);
      req.authUser = user || null;
      return next();
    } catch {
      req.authUser = null;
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
