import zlib from 'node:zlib';

const DEFAULT_ALLOWED_FRAME_ANCESTORS =
  "'self' https://web.telegram.org https://*.telegram.org https://t.me https://*.t.me https://max.ru https://*.max.ru https://oneme.ru https://*.oneme.ru https://vk.com https://*.vk.com https://vk.ru https://*.vk.ru";

const DEFAULT_CONNECT_SRC =
  "'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*";

/**
 * Applies production security & cross-origin headers compatible with Telegram and MAX Mini App WebViews/iframes.
 */
export function securityHeadersMiddleware() {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    // Explicitly allow cross-origin resource loading for GitHub Pages / Telegram / MAX WebViews
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Explicitly omit X-Frame-Options (DENY/SAMEORIGIN) and COOP/COEP restrictions so WebViews & iframes work seamlessly.
    if (!req.path.startsWith('/api')) {
      res.setHeader(
        'Content-Security-Policy',
        `frame-ancestors ${DEFAULT_ALLOWED_FRAME_ANCESTORS}; connect-src ${DEFAULT_CONNECT_SRC};`,
      );
    }
    next();
  };
}

/**
 * Lightweight zero-dependency Gzip compression middleware for JSON, HTML, CSS, and JS >= 1 KB.
 */
export function gzipCompressionMiddleware(minBytes = 1024) {
  return (req, res, next) => {
    const accept = String(req.headers?.['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept) || req.method === 'HEAD') {
      return next();
    }

    const origEnd = res.end.bind(res);
    const origWrite = res.write.bind(res);
    const chunks = [];
    let bypassed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        chunks.length = 0;
      }
    });

    const shouldCompressType = () => {
      const ct = String(res.getHeader('Content-Type') || '').toLowerCase();
      return (
        ct.includes('application/json') ||
        ct.includes('text/') ||
        ct.includes('javascript') ||
        ct.includes('svg+xml')
      );
    };

    res.write = (chunk, encoding, cb) => {
      if (bypassed) return origWrite(chunk, encoding, cb);
      if (res.getHeader('Content-Encoding')) {
        bypassed = true;
        return origWrite(chunk, encoding, cb);
      }
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }
      if (typeof cb === 'function') cb();
      return true;
    };

    res.end = (chunk, encoding, cb) => {
      if (bypassed || res.getHeader('Content-Encoding')) {
        return origEnd(chunk, encoding, cb);
      }
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }
      const raw = Buffer.concat(chunks);
      if (raw.length < minBytes || !shouldCompressType()) {
        return origEnd(raw, undefined, cb);
      }
      zlib.gzip(raw, (err, compressed) => {
        if (err || res.headersSent) {
          return origEnd(raw, undefined, cb);
        }
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        return origEnd(compressed, undefined, cb);
      });
      return res;
    };

    return next();
  };
}

/**
 * In-memory sliding-window rate limiter with bounded bucket cleanup.
 */
export function createRateLimiter({ windowMs = 60_000, maxRequests = 30, message = 'Слишком много запросов, попробуйте позже' } = {}) {
  const buckets = new Map();

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(30_000, windowMs));
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const userKey = req.authUser ? `u:${req.authUser.id}` : `ip:${ip}`;
    const now = Date.now();
    const existing = buckets.get(userKey);

    if (!existing || existing.resetAt <= now) {
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      buckets.set(userKey, { count: 1, resetAt: now + windowMs });
      return next();
    }

    existing.count += 1;
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

/**
 * Restricts destructive operations (snapshot restore, clean start) to env-configured main superadmins.
 */
export function requireEnvSuperAdmin(req, res, next) {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  if (req.authUser.role !== 'admin' || !req.authUser.isEnvSuperAdmin) {
    return res.status(403).json({
      error: 'Действие доступно только главному администратору (из ADMIN_IDS / MAX_ADMIN_IDS)',
    });
  }
  return next();
}
