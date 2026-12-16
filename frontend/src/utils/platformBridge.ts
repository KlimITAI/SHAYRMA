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
  ready?: () => void;
  expand?: () => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppApi;
    };
    WebApp?: MaxWebAppApi;
  }
}

export function detectMiniAppPlatform(
  search: string,
  tgWebApp?: TelegramWebAppApi,
  maxWebApp?: MaxWebAppApi,
): MiniAppPlatform {
  const params = new URLSearchParams(search);
  const queryPlatform = params.get('platform');
  if (queryPlatform === 'max') {
    return 'max';
  }
  if (queryPlatform === 'tg' || queryPlatform === 'telegram') {
    return 'telegram';
  }

  if (tgWebApp && ((tgWebApp.initData && tgWebApp.initData.length > 0) || (tgWebApp.platform && tgWebApp.platform !== 'unknown'))) {
    return 'telegram';
  }

  if (maxWebApp && maxWebApp.initData && maxWebApp.initData.length > 0) {
    return 'max';
  }

  return 'web';
}

function loadExternalScriptOnce(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve();
      return;
    }
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
}

export function initMiniAppEnvironment(): MiniAppPlatform {
  if (typeof window === 'undefined') {
    return 'web';
  }

  const platform = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
  );

  if (platform === 'telegram') {
    const tg = window.Telegram?.WebApp;
    tg?.ready?.();
    tg?.expand?.();
    tg?.disableVerticalSwipes?.();
    tg?.setHeaderColor?.('#121110');
    tg?.setBackgroundColor?.('#121110');
  } else if (platform === 'max') {
    void loadExternalScriptOnce('https://st.max.ru/js/max-web-app.js').then(() => {
      window.WebApp?.ready?.();
      window.WebApp?.expand?.();
    });
  }

  return platform;
}
