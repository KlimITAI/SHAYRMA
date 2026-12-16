import type { MiniAppPlatform } from '../types/menu';

export interface MiniAppUserHint {
  id?: number | string;
  first_name?: string;
  username?: string;
}

export interface TelegramWebAppApi {
  initData?: string;
  initDataUnsafe?: { user?: MiniAppUserHint };
  platform?: string;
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
  }
}

const MAX_SDK_URL = 'https://st.max.ru/js/max-web-app.js';
const WEB_UID_STORAGE_KEY = 'lyubo_web_uid';

function hasMaxHashParams(hash: string): boolean {
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return false;
  const params = new URLSearchParams(cleaned);
  return Boolean(params.get('WebAppData') || params.get('WebAppPlatform'));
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
      initData: maxApp?.initData || '',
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

function loadMaxSdkOnce(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || window.WebApp) {
      resolve();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${MAX_SDK_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => resolve(), { once: true });
      window.setTimeout(resolve, 1500);
      return;
    }

    const script = document.createElement('script');
    script.src = MAX_SDK_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
}

function activateMaxWebApp(): void {
  window.WebApp?.ready?.();
  window.WebApp?.expand?.();
  window.WebApp?.disableVerticalSwipes?.();
}

export function initMiniAppEnvironment(): MiniAppPlatform {
  if (typeof window === 'undefined') {
    return 'web';
  }

  const platform = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
    window.location.hash,
  );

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
      void loadMaxSdkOnce().then(activateMaxWebApp);
    }
  }

  return platform;
}
