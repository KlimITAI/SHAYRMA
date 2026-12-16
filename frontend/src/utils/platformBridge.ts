export type MiniAppPlatform = 'telegram' | 'max' | 'web';

export interface TelegramWebAppApi {
  initData?: string;
  platform?: string;
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
}

export interface MaxWebAppApi {
  initData?: string;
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
      // Safety timeout in case the static script already finished or errored before listener attach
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
