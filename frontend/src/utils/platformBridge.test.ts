import { describe, expect, it } from 'vitest';
import { detectMiniAppPlatform } from './platformBridge';

describe('platformBridge', () => {
  it('detects telegram from initData or non-unknown platform', () => {
    expect(detectMiniAppPlatform('', { initData: 'query_id=123', platform: 'android' })).toBe(
      'telegram',
    );
    expect(detectMiniAppPlatform('', { initData: '', platform: 'tdesktop' })).toBe('telegram');
  });

  it('detects max from query flag or MAX WebApp initData', () => {
    expect(detectMiniAppPlatform('?platform=max', { initData: '', platform: 'unknown' })).toBe(
      'max',
    );
    expect(
      detectMiniAppPlatform('', { initData: '', platform: 'unknown' }, { initData: 'hash=abc' }),
    ).toBe('max');
  });

  it('falls back to web in regular browser', () => {
    expect(detectMiniAppPlatform('', { initData: '', platform: 'unknown' })).toBe('web');
  });
});
