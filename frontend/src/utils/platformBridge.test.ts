import { afterEach, describe, expect, it } from 'vitest';
import {
  detectMiniAppPlatform,
  ensureMiniAppSdkReady,
  extractMaxInitDataFromHash,
  getPlatformAuthPayload,
  initMiniAppEnvironment,
  isMaxEnvironmentHint,
  parseFirstNameFromInitData,
} from './platformBridge';

describe('platformBridge', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: originalWindow });
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: originalDocument });
  });

  it('detects telegram from initData or non-unknown platform', () => {
    expect(detectMiniAppPlatform('', { initData: 'query_id=123', platform: 'android' })).toBe(
      'telegram',
    );
    expect(detectMiniAppPlatform('', { initData: '', platform: 'tdesktop' })).toBe('telegram');
  });

  it('detects max from query flag, MAX WebApp fields, referrer, or location hash', () => {
    expect(detectMiniAppPlatform('?platform=max', { initData: '', platform: 'unknown' })).toBe(
      'max',
    );
    expect(
      detectMiniAppPlatform('', { initData: '', platform: 'unknown' }, { initData: 'hash=abc' }),
    ).toBe('max');
    expect(
      detectMiniAppPlatform('', { initData: '', platform: 'unknown' }, { platform: 'android' }),
    ).toBe('max');
    expect(
      detectMiniAppPlatform(
        '',
        { initData: '', platform: 'unknown' },
        undefined,
        '#WebAppData=abc&WebAppPlatform=ios',
      ),
    ).toBe('max');
    expect(isMaxEnvironmentHint('', '', 'https://web.max.ru/')).toBe(true);
    expect(extractMaxInitDataFromHash('#WebAppData=user%3D123&WebAppPlatform=desktop')).toBe(
      'user=123',
    );
  });

  it('falls back to web in regular browser', () => {
    expect(
      detectMiniAppPlatform('', { initData: '', platform: 'unknown' }, { initData: '', platform: null }),
    ).toBe('web');
  });

  it('persists MAX WebAppData in sessionStorage and recovers identity even when SDK global is missing', () => {
    const ssMap = new Map<string, string>();
    const encodedUser = encodeURIComponent(JSON.stringify({ id: 777, first_name: 'КлимМАКС' }));
    const rawInit = `auth_date=1800000000&user=${encodedUser}&hash=deadbeef`;
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: { referrer: 'https://web.max.ru/', querySelector: () => null },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: { search: '', hash: `#WebAppData=${encodeURIComponent(rawInit)}&WebAppPlatform=android` },
        sessionStorage: {
          getItem: (k: string) => ssMap.get(k) ?? null,
          setItem: (k: string, v: string) => ssMap.set(k, v),
        },
        localStorage: { getItem: () => null, setItem: () => {} },
        setTimeout: globalThis.setTimeout.bind(globalThis),
      },
    });

    expect(initMiniAppEnvironment()).toBe('max');
    // Simulate subsequent reload where location.hash lost fragment: sessionStorage still recovers it
    globalThis.window.location.hash = '';
    const payload = getPlatformAuthPayload();
    expect(payload.platform).toBe('max');
    expect(payload.initData).toBe(rawInit);
    expect(payload.firstName).toBe('КлимМАКС');
    expect(parseFirstNameFromInitData(rawInit, 'Гость')).toBe('КлимМАКС');
  });

  it('does not hang on already-failed or initialized SDK during ensureMiniAppSdkReady', async () => {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        referrer: '',
        querySelector: () => ({ dataset: { lyuboSdkState: 'error' }, addEventListener: () => {} }),
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        location: { search: '?platform=max', hash: '' },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        WebViewHandler: {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
      },
    });

    const t0 = Date.now();
    await ensureMiniAppSdkReady({ maxWaitMs: 500 });
    expect(Date.now() - t0).toBeLessThan(150);
  });
});
