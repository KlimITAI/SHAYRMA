import type { MiniAppPlatform } from '../types/menu';

export interface MiniAppUserHint {
  id?: number | string;
  first_name?: string;
  username?: string;
}

export type HapticImpactStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
export type HapticNotificationType = 'error' | 'success' | 'warning';

export interface MiniAppHapticFeedbackApi {
  impactOccurred?: (style: HapticImpactStyle, disableVibrationFallback?: boolean) => void;
  notificationOccurred?: (type: HapticNotificationType, disableVibrationFallback?: boolean) => void;
  selectionChanged?: (disableVibrationFallback?: boolean) => void;
}

export interface TelegramWebAppApi {
  initData?: string;
  initDataUnsafe?: { user?: MiniAppUserHint };
  platform?: string;
  HapticFeedback?: MiniAppHapticFeedbackApi;
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
}

export interface MaxWebAppApi {
  initData?: string;
  initDataUnsafe?: { user?: MiniAppUserHint };
  platform?: string | null;
  HapticFeedback?: MiniAppHapticFeedbackApi;
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => Promise<unknown> | void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppApi;
    };
    WebApp?: MaxWebAppApi;
    WebViewHandler?: unknown;
    TelegramWebviewProxy?: unknown;
  }
}

const MAX_SDK_URL = 'https://st.max.ru/js/max-web-app.js';
const TELEGRAM_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';
const WEB_UID_STORAGE_KEY = 'lyubo_web_uid';
const MAX_REFERRER_RE = /^https:\/\/[^/]*\.(?:max|oneme)\.ru\//i;

function hasMaxHashParams(hash: string): boolean {
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return false;
  const params = new URLSearchParams(cleaned);
  return Boolean(params.get('WebAppData') || params.get('WebAppPlatform'));
}

function hasTelegramHashParams(hash: string): boolean {
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return false;
  const params = new URLSearchParams(cleaned);
  return Boolean(params.get('tgWebAppData') || params.get('tgWebAppPlatform'));
}

export function extractMaxInitDataFromHash(hash: string): string {
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return '';
  try {
    return new URLSearchParams(cleaned).get('WebAppData') || '';
  } catch {
    return '';
  }
}

export function isMaxEnvironmentHint(search = '', hash = '', referrer = ''): boolean {
  const queryPlatform = new URLSearchParams(search).get('platform');
  if (queryPlatform === 'max') return true;
  if (hasMaxHashParams(hash)) return true;
  if (typeof window !== 'undefined' && window.WebViewHandler) return true;
  return MAX_REFERRER_RE.test(referrer);
}

export function isTelegramEnvironmentHint(search = '', hash = ''): boolean {
  const queryPlatform = new URLSearchParams(search).get('platform');
  if (queryPlatform === 'tg' || queryPlatform === 'telegram') return true;
  if (hasTelegramHashParams(hash)) return true;
  return typeof window !== 'undefined' && Boolean(window.TelegramWebviewProxy);
}

export function detectMiniAppPlatform(
  search: string,
  tgWebApp?: TelegramWebAppApi,
  maxWebApp?: MaxWebAppApi,
  hash = '',
): MiniAppPlatform {
  const params = new URLSearchParams(search);
  const queryPlatform = params.get('platform');
  if (queryPlatform === 'max') {
    return 'max';
  }
  if (queryPlatform === 'tg' || queryPlatform === 'telegram') {
    return 'telegram';
  }

  if (
    tgWebApp &&
    ((tgWebApp.initData && tgWebApp.initData.length > 0) ||
      (tgWebApp.platform && tgWebApp.platform !== 'unknown'))
  ) {
    return 'telegram';
  }

  if (
    (maxWebApp && ((maxWebApp.initData && maxWebApp.initData.length > 0) || Boolean(maxWebApp.platform))) ||
    hasMaxHashParams(hash)
  ) {
    return 'max';
  }

  return 'web';
}

function getOrCreateWebUserId(): string {
  if (typeof window === 'undefined') return 'web-ssr';
  try {
    const existing = window.localStorage.getItem(WEB_UID_STORAGE_KEY);
    if (existing) return existing;
    const created = `web-${crypto.randomUUID()}`;
    window.localStorage.setItem(WEB_UID_STORAGE_KEY, created);
    return created;
  } catch {
    return `web-${Date.now()}`;
  }
}

export interface PlatformAuthPayload {
  platform: MiniAppPlatform;
  initData: string;
  webUserId: string;
  firstName: string;
}

export function getPlatformAuthPayload(): PlatformAuthPayload {
  if (typeof window === 'undefined') {
    return { platform: 'web', initData: '', webUserId: 'web-ssr', firstName: 'Гость сайта' };
  }

  const platform = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
    window.location.hash,
  );

  if (platform === 'telegram') {
    const tg = window.Telegram?.WebApp;
    return {
      platform: 'telegram',
      initData: tg?.initData || '',
      webUserId: '',
      firstName: tg?.initDataUnsafe?.user?.first_name || 'Гость Telegram',
    };
  }

  if (platform === 'max') {
    const maxApp = window.WebApp;
    return {
      platform: 'max',
      initData: maxApp?.initData || extractMaxInitDataFromHash(window.location.hash),
      webUserId: '',
      firstName: maxApp?.initDataUnsafe?.user?.first_name || 'Гость MAX',
    };
  }

  return {
    platform: 'web',
    initData: '',
    webUserId: getOrCreateWebUserId(),
    firstName: 'Гость сайта',
  };
}

function loadExternalSdkOnce(src: string, isReady: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || isReady()) {
      resolve();
      return;
    }

    const done = () => resolve();
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', done, { once: true });
      existing.addEventListener('error', done, { once: true });
      window.setTimeout(done, 2500);
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = done;
    script.onerror = done;
    document.head.appendChild(script);
    window.setTimeout(done, 2500);
  });
}

export async function ensureMiniAppSdkReady(): Promise<void> {
  if (typeof window === 'undefined') return;
  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  if (isMaxEnvironmentHint(window.location.search, window.location.hash, referrer)) {
    await loadExternalSdkOnce(MAX_SDK_URL, () => Boolean(window.WebApp));
    return;
  }
  if (isTelegramEnvironmentHint(window.location.search, window.location.hash)) {
    await loadExternalSdkOnce(TELEGRAM_SDK_URL, () => Boolean(window.Telegram?.WebApp));
  }
}

function activateMaxWebApp(): void {
  window.WebApp?.ready?.();
  window.WebApp?.expand?.();
  try {
    void Promise.resolve(window.WebApp?.disableVerticalSwipes?.()).catch(() => undefined);
  } catch {
    // Ignore unsupported swipe-lock errors in desktop/web MAX clients
  }
}

export function initMiniAppEnvironment(): MiniAppPlatform {
  if (typeof window === 'undefined') {
    return 'web';
  }

  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const detected = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
    window.location.hash,
  );
  const platform =
    detected === 'web' && isMaxEnvironmentHint(window.location.search, window.location.hash, referrer)
      ? 'max'
      : detected;

  if (platform === 'telegram') {
    const tg = window.Telegram?.WebApp;
    tg?.ready?.();
    tg?.expand?.();
    tg?.disableVerticalSwipes?.();
    tg?.setHeaderColor?.('#121110');
    tg?.setBackgroundColor?.('#121110');
  } else if (platform === 'max') {
    if (window.WebApp) {
      activateMaxWebApp();
    } else {
      void loadExternalSdkOnce(MAX_SDK_URL, () => Boolean(window.WebApp)).then(activateMaxWebApp);
    }
  }

  return platform;
}
