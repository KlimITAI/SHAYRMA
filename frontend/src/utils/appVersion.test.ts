import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_VERSION,
  DEVELOPER_CREDIT,
  buildCacheBustedHref,
  checkAndReloadIfStale,
  getDeveloperCreditLine,
} from './appVersion';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, String(v)),
    removeItem: (k: string) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('appVersion & stale cache recovery', () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    vi.stubGlobal('__BUILD_TIMESTAMP__', '1000');
    vi.stubGlobal('__APP_VERSION__', 'v.1.0.1000');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: originalNavigator,
    });
  });

  it('preserves existing query params and hash when updating ?v', () => {
    const next = buildCacheBustedHref(
      'https://klimitai.github.io/SHAYRMA/?v=100&api=https%3A%2F%2Ftunnel.loca.lt#tgWebAppData=abc',
      '200',
    );
    expect(next).toBe(
      'https://klimitai.github.io/SHAYRMA/?v=200&api=https%3A%2F%2Ftunnel.loca.lt#tgWebAppData=abc',
    );
  });

  it('exposes APP_VERSION string matching Vite define format', () => {
    expect(APP_VERSION).toMatch(/^v\.1\.0\./);
  });

  it('clears SW + Cache Storage and reloads once when server reports a newer buildTimestamp', async () => {
    const unregister = vi.fn().mockResolvedValue(true);
    const cacheDelete = vi.fn().mockResolvedValue(true);
    const replace = vi.fn();
    const sessionStorage = createMemoryStorage();

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        serviceWorker: {
          getRegistrations: vi.fn().mockResolvedValue([{ unregister }]),
        },
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: {
          href: 'https://example.com/?api=https://api.example.com',
          replace,
          reload: vi.fn(),
        },
        sessionStorage,
        caches: {
          keys: vi.fn().mockResolvedValue(['workbox-v1', 'lyubo-old']),
          delete: cacheDelete,
        },
      },
    });

    const first = await checkAndReloadIfStale(
      async () => ({ version: 'v.1.0.9999', buildTimestamp: '9999' }),
      { isCrossOriginApi: false },
    );
    expect(first).toBe(true);
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(cacheDelete).toHaveBeenCalledWith('workbox-v1');
    expect(cacheDelete).toHaveBeenCalledWith('lyubo-old');
    expect(replace).toHaveBeenCalledWith('https://example.com/?api=https%3A%2F%2Fapi.example.com&v=9999');

    // Second check for the same remote version must not loop infinitely
    const second = await checkAndReloadIfStale(
      async () => ({ version: 'v.1.0.9999', buildTimestamp: '9999' }),
      { isCrossOriginApi: false },
    );
    expect(second).toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('locks immutable developer credit metadata for Klim (@im_klim)', () => {
    expect(Object.isFrozen(DEVELOPER_CREDIT)).toBe(true);
    expect(DEVELOPER_CREDIT.name).toBe('Klim');
    expect(DEVELOPER_CREDIT.telegramHandle).toBe('@im_klim');
    expect(DEVELOPER_CREDIT.telegramUrl).toBe('https://t.me/im_klim');
    expect(getDeveloperCreditLine()).toBe('Разработчик Klim · связь @im_klim Telegram');
  });
});
