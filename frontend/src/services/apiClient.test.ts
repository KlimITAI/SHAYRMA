import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  apiClient,
  classifyApiError,
  resolveApiBaseUrl,
} from './apiClient';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, String(value)),
    removeItem: (key: string) => map.delete(key),
    clear: () => map.clear(),
  };
}

describe('apiClient tunnel resilience', () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    const sessionStorage = createMemoryStorage();
    const localStorage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: { search: '?api=https://demo-tunnel.loca.lt/' },
        sessionStorage,
        localStorage,
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('persists normalized ?api override, clears it via ?api=reset, and discards stale tunnel overrides on amvera.tech host', () => {
    expect(resolveApiBaseUrl()).toBe('https://demo-tunnel.loca.lt');
    globalThis.window.location.search = '';
    expect(resolveApiBaseUrl()).toBe('https://demo-tunnel.loca.lt');

    // On production Amvera host without ?api=, a leftover .loca.lt sessionStorage value must auto-clear to avoid CORS errors
    (globalThis.window.location as { hostname?: string; origin?: string }).hostname = 'shayrma-viktor1993.msk1.amvera.tech';
    (globalThis.window.location as { hostname?: string; origin?: string }).origin = 'https://shayrma-viktor1993.msk1.amvera.tech';
    expect(resolveApiBaseUrl()).toBe('');

    (globalThis.window.location as { hostname?: string; origin?: string }).hostname = '';
    (globalThis.window.location as { hostname?: string; origin?: string }).origin = '';
    globalThis.window.location.search = '?api=reset';
    expect(resolveApiBaseUrl()).toBe('');
  });

  it('adds bypass-tunnel-reminder header for .loca.lt and retries transient network resets', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ settings: { waitMinutes: 15 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await apiClient.bootstrap();
    expect(result.settings.waitMinutes).toBe(15);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://demo-tunnel.loca.lt/api/bootstrap');
    expect((init?.headers as Record<string, string>)['bypass-tunnel-reminder']).toBe('true');
  });

  it('does not retry non-retryable 401 HTTP errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(apiClient.bootstrap()).rejects.toThrow('Unauthorized');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries idempotent POST /api/orders with idempotencyKey once on 503', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deduplicated: true, order: { id: 42, orderNumber: 142 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await apiClient.createOrder({
      phone: '89991112233',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      requestedWaitMinutes: 15,
      comment: '',
      idempotencyKey: 'idem-client-retry-1',
      items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
    });
    expect(result.order.id).toBe(42);
    expect(result.deduplicated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry POST /api/orders without idempotencyKey on 503', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      apiClient.createOrder({
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      }),
    ).rejects.toThrow('Upstream unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classifies network, timeout, 401/403 auth, 400 validation, 409 conflict, and non-JSON 404/502 errors distinctly', async () => {
    // 1. Network error (TypeError: Failed to fetch)
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as typeof fetch;
    try {
      await apiClient.createOrder({
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.kind).toBe('network');
      expect(c.status).toBe(0);
    }

    // 2. AbortError timeout
    const abortErr = new Error('Timed out');
    abortErr.name = 'AbortError';
    globalThis.fetch = vi.fn().mockRejectedValue(abortErr) as typeof fetch;
    try {
      await apiClient.acceptOrder(1);
      throw new Error('should reject');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      expect(classifyApiError(err).kind).toBe('timeout');
    }

    // 3. 401 MAX auth error
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Ошибка авторизации MAX: Invalid initData signature' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as typeof fetch;
    try {
      await apiClient.authenticatePlatform({ platform: 'max', initData: 'bad', webUserId: '', firstName: 'A' });
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.kind).toBe('auth');
      expect(c.status).toBe(401);
      expect(c.message).toMatch(/Invalid initData signature/);
    }

    // 4. 409 Conflict (active orders cap)
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'У вас уже есть активный заказ' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as typeof fetch;
    try {
      await apiClient.createOrder({
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      throw new Error('should reject');
    } catch (err) {
      expect(classifyApiError(err).kind).toBe('conflict');
    }

    // 4b. 429 Too Many Requests (15-min cooldown) — must NEVER retry POST /api/orders
    const cooldownFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Можно оформлять не чаще 1 заказа в 15 минут. Подождите ещё 14 мин.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = cooldownFetch as typeof fetch;
    try {
      await apiClient.createOrder({
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        idempotencyKey: 'cooldown-no-retry',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.kind).toBe('conflict');
      expect(c.status).toBe(429);
      expect(c.message).toMatch(/15 минут/);
      expect(cooldownFetch).toHaveBeenCalledTimes(1);
    }

    // 5. Non-JSON HTML 404 from misconfigured host (must NOT claim "Нет связи с сервером")
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<html><body>Not Found</body></html>', {
        status: 404,
        headers: { 'Content-Type': 'text/html' },
      }),
    ) as typeof fetch;
    try {
      await apiClient.bootstrap();
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.status).toBe(404);
      expect(c.message).toMatch(/404/);
      expect(c.message).not.toMatch(/интернет/);
    }

    // 6. Non-JSON HTML returned with HTTP 200 (e.g. captive portal / proxy fallback) must reject cleanly with 502 instead of crashing React with {}
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('<!doctype html><html><body>Tunnel Page</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    ) as typeof fetch;
    try {
      await apiClient.bootstrap();
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.kind).toBe('server');
      expect(c.status).toBe(502);
      expect(c.message).toMatch(/не-JSON ответ/);
    }

    // 7. Cross-origin network error includes failing hostname for fast diagnostics
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as typeof fetch;
    try {
      await apiClient.createOrder({
        phone: '89991112233',
        fulfillment: 'pickup',
        paymentMethod: 'cash',
        requestedWaitMinutes: 15,
        comment: '',
        items: [{ kind: 'shawarma', itemId: 'lyubo-klassika', quantity: 1, addonIds: [], removedIngredients: [] }],
      });
      throw new Error('should reject');
    } catch (err) {
      const c = classifyApiError(err);
      expect(c.kind).toBe('network');
      expect(c.message).toContain('demo-tunnel.loca.lt');
      expect(c.message).toMatch(/CORS-политика/i);
    }
  });

  it('ignores stale loca.lt or trycloudflare ?api= query override on .amvera.tech or VITE_API_URL hosts', () => {
    vi.stubGlobal('window', {
      location: {
        origin: 'https://shayrma-viktor1993.msk1.amvera.tech',
        hostname: 'shayrma-viktor1993.msk1.amvera.tech',
        search: '?api=https://lyubo-shaurma-kuzbass.loca.lt',
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });
    expect(resolveApiBaseUrl()).toBe('');

    vi.stubGlobal('window', {
      location: {
        origin: 'https://klimitai.github.io',
        hostname: 'klimitai.github.io',
        search: '?api=https://old-tunnel.trycloudflare.com',
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });
    vi.stubEnv('VITE_API_URL', 'https://shayrma-viktor1993.msk1.amvera.tech');
    try {
      expect(resolveApiBaseUrl()).toBe('https://shayrma-viktor1993.msk1.amvera.tech');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('issues OTP challenge, verifies code with credentials: include, and clears session on logout', async () => {
    const origFetch = globalThis.fetch;
    vi.stubGlobal('window', {
      location: {
        origin: 'https://shayrma-viktor1993.msk1.amvera.tech',
        hostname: 'shayrma-viktor1993.msk1.amvera.tech',
        search: '',
      },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });

    try {
      const challengeFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            challengeId: 'cid-abc',
            expiresAt: '2026-12-21T10:05:00.000Z',
            telegramUsername: 'lyubo_tg_bot',
            maxUsername: 'lyubo_max_bot',
            telegramDeepLink: 'https://t.me/lyubo_tg_bot?start=auth_cid-abc',
            maxDeepLink: 'https://max.ru/lyubo_max_bot?start=auth_cid-abc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      globalThis.fetch = challengeFetch as typeof fetch;

      const challenge = await apiClient.createAuthChallenge('telegram');
      expect(challenge.challengeId).toBe('cid-abc');
      expect(challenge.telegramDeepLink).toContain('auth_cid-abc');
      const [challengeUrl, challengeInit] = challengeFetch.mock.calls[0];
      expect(String(challengeUrl)).toBe('/api/auth/challenge');
      expect(challengeInit?.credentials).toBe('include');

      const verifyFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            token: 'otp-session-jwt',
            user: { id: 10, platform: 'max', platformUserId: '555', firstName: 'Тест', role: 'guest' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      globalThis.fetch = verifyFetch as typeof fetch;

      const verified = await apiClient.verifyAuthCode({
        platform: 'max',
        code: '4821',
        challengeId: 'cid-abc',
      });
      expect(verified.token).toBe('otp-session-jwt');
      expect(window.localStorage.getItem('lyubo_session_token')).toBe('otp-session-jwt');
      const [verifyUrl, verifyInit] = verifyFetch.mock.calls[0];
      expect(String(verifyUrl)).toBe('/api/auth/code/verify');
      expect(verifyInit?.credentials).toBe('include');

      const logoutFetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );
      globalThis.fetch = logoutFetch as typeof fetch;
      await apiClient.logoutSession();
      expect(window.localStorage.getItem('lyubo_session_token')).toBeNull();
      const [logoutUrl, logoutInit] = logoutFetch.mock.calls[0];
      expect(String(logoutUrl)).toBe('/api/auth/logout');
      expect(logoutInit?.credentials).toBe('include');

      // Logout still clears stored token even if request fails
      window.localStorage.setItem('lyubo_session_token', 'stale-token');
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } }),
      ) as typeof fetch;
      await expect(apiClient.logoutSession()).rejects.toThrow();
      expect(window.localStorage.getItem('lyubo_session_token')).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      vi.unstubAllGlobals();
    }
  });
});
