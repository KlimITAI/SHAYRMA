import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  haptic,
  isHapticsEnabled,
  resetHapticsDebounceForTest,
  setHapticsEnabled,
  triggerImpact,
  triggerNotification,
  triggerSelection,
} from './haptics';

describe('tactile haptics across Telegram, MAX, and mobile web', () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    resetHapticsDebounceForTest();
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
        },
        matchMedia: () => ({ matches: false }),
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        vibrate: vi.fn(() => true),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
  });

  it('uses Telegram WebApp.HapticFeedback natively when present', () => {
    const impactOccurred = vi.fn();
    const notificationOccurred = vi.fn();
    const selectionChanged = vi.fn();
    (globalThis.window as unknown as Record<string, unknown>).Telegram = {
      WebApp: {
        platform: 'ios',
        HapticFeedback: { impactOccurred, notificationOccurred, selectionChanged },
      },
    };

    triggerImpact('medium');
    resetHapticsDebounceForTest();
    triggerSelection();
    triggerNotification('success');

    expect(impactOccurred).toHaveBeenCalledWith('medium');
    expect(selectionChanged).toHaveBeenCalledOnce();
    expect(notificationOccurred).toHaveBeenCalledWith('success');
  });

  it('uses MAX Bridge WebApp.HapticFeedback with hardware fallback flag false', () => {
    const impactOccurred = vi.fn();
    const notificationOccurred = vi.fn();
    const selectionChanged = vi.fn();
    (globalThis.window as unknown as Record<string, unknown>).WebApp = {
      platform: 'android',
      HapticFeedback: { impactOccurred, notificationOccurred, selectionChanged },
    };

    haptic.tapMedium();
    resetHapticsDebounceForTest();
    haptic.select();
    haptic.error();

    expect(impactOccurred).toHaveBeenCalledWith('medium', false);
    expect(selectionChanged).toHaveBeenCalledWith(false);
    expect(notificationOccurred).toHaveBeenCalledWith('error', false);
  });

  it('falls back to navigator.vibrate on mobile browsers and stays silent on desktop', () => {
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        vibrate: vibrateMock,
      },
    });

    // Desktop browser should not vibrate
    triggerImpact('light');
    expect(vibrateMock).not.toHaveBeenCalled();

    // Mobile device should trigger vibration patterns cleanly
    resetHapticsDebounceForTest();
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        vibrate: vibrateMock,
      },
    });

    triggerImpact('medium');
    resetHapticsDebounceForTest();
    haptic.success();
    expect(vibrateMock).toHaveBeenNthCalledWith(1, 18);
    expect(vibrateMock).toHaveBeenNthCalledWith(2, [14, 35, 24]);
  });

  it('respects stored haptics enabled preference', () => {
    const impactOccurred = vi.fn();
    (globalThis.window as unknown as Record<string, unknown>).Telegram = {
      WebApp: { platform: 'android', HapticFeedback: { impactOccurred } },
    };

    expect(isHapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);

    haptic.tapLight();
    expect(impactOccurred).not.toHaveBeenCalled();

    setHapticsEnabled(true);
    haptic.tapLight();
    expect(impactOccurred).toHaveBeenCalledWith('light');
  });
});
