import type {
  HapticImpactStyle,
  HapticNotificationType,
  MiniAppHapticFeedbackApi,
} from './platformBridge';

const HAPTICS_STORAGE_KEY = 'lyubo_haptics_enabled';
const IMPACT_DEBOUNCE_MS = 25;

const VIBRATION_PATTERNS: Record<HapticImpactStyle | HapticNotificationType | 'selection', number | number[]> = {
  light: 10,
  soft: 12,
  medium: 18,
  rigid: 14,
  heavy: 28,
  selection: 7,
  success: [14, 35, 24],
  warning: [20, 45, 20],
  error: [26, 40, 26, 40, 32],
};

let lastImpactTs = 0;

export function resetHapticsDebounceForTest(): void {
  lastImpactTs = 0;
}

export function isHapticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(HAPTICS_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage restrictions inside embedded WebViews
  }
}

function getTimeNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isMobileTouchFallbackEligible(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const tgPlatform = String(window.Telegram?.WebApp?.platform || '').toLowerCase();
  const maxPlatform = String(window.WebApp?.platform || '').toLowerCase();
  if (tgPlatform === 'android' || tgPlatform === 'ios' || maxPlatform === 'android' || maxPlatform === 'ios') {
    return true;
  }
  if (tgPlatform === 'tdesktop' || tgPlatform === 'macos' || maxPlatform === 'desktop') {
    return false;
  }

  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  const hasMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
  const hasCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return hasMobileUa || hasCoarsePointer;
}

function hasUsableHapticApi(api: MiniAppHapticFeedbackApi | undefined): api is MiniAppHapticFeedbackApi {
  return Boolean(
    api &&
      (typeof api.impactOccurred === 'function' ||
        typeof api.notificationOccurred === 'function' ||
        typeof api.selectionChanged === 'function'),
  );
}

function vibrateFallback(pattern: number | number[]): boolean {
  if (!isMobileTouchFallbackEligible()) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}

export function triggerImpact(style: HapticImpactStyle = 'light'): void {
  if (typeof window === 'undefined' || !isHapticsEnabled()) return;
  const now = getTimeNow();
  if (now - lastImpactTs < IMPACT_DEBOUNCE_MS) return;
  lastImpactTs = now;

  try {
    const tgHaptic = window.Telegram?.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(tgHaptic) && typeof tgHaptic.impactOccurred === 'function') {
      tgHaptic.impactOccurred(style);
      return;
    }

    const maxHaptic = window.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(maxHaptic) && typeof maxHaptic.impactOccurred === 'function') {
      // Allow MAX Bridge hardware motor fallback on Android; swallow async bridge timeouts silently
      void Promise.resolve(maxHaptic.impactOccurred(style, false)).catch(() => {
        vibrateFallback(VIBRATION_PATTERNS[style]);
      });
      return;
    }
  } catch {
    // Fall through gracefully to Web Vibration fallback
  }

  vibrateFallback(VIBRATION_PATTERNS[style]);
}

export function triggerSelection(): void {
  if (typeof window === 'undefined' || !isHapticsEnabled()) return;
  const now = getTimeNow();
  if (now - lastImpactTs < IMPACT_DEBOUNCE_MS) return;
  lastImpactTs = now;

  try {
    const tgHaptic = window.Telegram?.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(tgHaptic) && typeof tgHaptic.selectionChanged === 'function') {
      tgHaptic.selectionChanged();
      return;
    }

    const maxHaptic = window.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(maxHaptic) && typeof maxHaptic.selectionChanged === 'function') {
      void Promise.resolve(maxHaptic.selectionChanged(false)).catch(() => {
        vibrateFallback(VIBRATION_PATTERNS.selection);
      });
      return;
    }
  } catch {
    // Fall through gracefully
  }

  vibrateFallback(VIBRATION_PATTERNS.selection);
}

export function triggerNotification(type: HapticNotificationType): void {
  if (typeof window === 'undefined' || !isHapticsEnabled()) return;
  lastImpactTs = getTimeNow();

  try {
    const tgHaptic = window.Telegram?.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(tgHaptic) && typeof tgHaptic.notificationOccurred === 'function') {
      tgHaptic.notificationOccurred(type);
      return;
    }

    const maxHaptic = window.WebApp?.HapticFeedback;
    if (hasUsableHapticApi(maxHaptic) && typeof maxHaptic.notificationOccurred === 'function') {
      void Promise.resolve(maxHaptic.notificationOccurred(type, false)).catch(() => {
        vibrateFallback(VIBRATION_PATTERNS[type]);
      });
      return;
    }
  } catch {
    // Fall through gracefully
  }

  vibrateFallback(VIBRATION_PATTERNS[type]);
}

export const haptic = {
  tapLight: () => triggerImpact('light'),
  tapMedium: () => triggerImpact('medium'),
  tapHeavy: () => triggerImpact('heavy'),
  tapSoft: () => triggerImpact('soft'),
  select: () => triggerSelection(),
  success: () => triggerNotification('success'),
  warning: () => triggerNotification('warning'),
  error: () => triggerNotification('error'),
  incomingOrder: () => {
    triggerImpact('heavy');
  },
} as const;
