import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, resolveApiBaseUrl } from './apiClient';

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

  it('persists normalized ?api override and clears it via ?api=reset', () => {
    expect(resolveApiBaseUrl()).toBe('https://demo-tunnel.loca.lt');
    globalThis.window.location.search = '';
    expect(resolveApiBaseUrl()).toBe('https://demo-tunnel.loca.lt');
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
});
