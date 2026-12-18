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
  safeAreaInset?: { top?: number; bottom?: number };
  HapticFeedback?: MiniAppHapticFeedbackApi;
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => Promise<unknown> | void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppApi & { safeAreaInset?: { top?: number; bottom?: number } };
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
const TG_REFERRER_RE = /^https:\/\/[^/]*\.(?:telegram\.org|t\.me)\//i;

function readSessionStorageSafe(key: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage?.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeSessionStorageSafe(key: string, value: string): void {
  if (typeof window === 'undefined' || !value) return;
  try {
    window.sessionStorage?.setItem(key, value);
  } catch {
    // Ignore storage restrictions inside embedded WebViews
  }
}

function readNavigationHash(): string {
  if (typeof window === 'undefined' || typeof window.performance?.getEntriesByType !== 'function') {
    return '';
  }
  try {
    const nav = window.performance.getEntriesByType('navigation')[0] as { name?: string } | undefined;
    return nav?.name ? new URL(nav.name).hash || '' : '';
  } catch {
    return '';
  }
}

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

export function extractTelegramInitDataFromHash(hash: string): string {
  const cleaned = hash.replace(/^#/, '');
  if (!cleaned) return '';
  try {
    return new URLSearchParams(cleaned).get('tgWebAppData') || '';
  } catch {
    return '';
  }
}

function resolvePersistedMaxInitData(hash = '', navHash = ''): string {
  const direct = extractMaxInitDataFromHash(hash) || extractMaxInitDataFromHash(navHash);
  if (direct) {
    writeSessionStorageSafe('WebAppData', direct);
    return direct;
  }
  const sdkInitData = typeof window !== 'undefined' ? window.WebApp?.initData || '' : '';
  if (sdkInitData) {
    writeSessionStorageSafe('WebAppData', sdkInitData);
    return sdkInitData;
  }
  return readSessionStorageSafe('WebAppData');
}

function resolvePersistedTelegramInitData(hash = '', navHash = ''): string {
  const sdkInitData = typeof window !== 'undefined' ? window.Telegram?.WebApp?.initData || '' : '';
  if (sdkInitData) {
    writeSessionStorageSafe('__lyubo_tg_init_data', sdkInitData);
    return sdkInitData;
  }
  const direct = extractTelegramInitDataFromHash(hash) || extractTelegramInitDataFromHash(navHash);
  if (direct) {
    writeSessionStorageSafe('__lyubo_tg_init_data', direct);
    return direct;
  }
  return readSessionStorageSafe('__lyubo_tg_init_data');
}

export function parseFirstNameFromInitData(rawInitData: string, fallback: string): string {
  if (!rawInitData) return fallback;
  const tryExtract = (raw: string): string | null => {
    try {
      const params = new URLSearchParams(raw);
      let rawUser = params.get('user');
      if (!rawUser) return null;
      if (rawUser.startsWith('%7B')) {
        rawUser = decodeURIComponent(rawUser);
      }
      const user = JSON.parse(rawUser) as { first_name?: string; name?: string; username?: string };
      const picked = user?.first_name || user?.name || user?.username;
      return picked ? String(picked) : null;
    } catch {
      return null;
    }
  };
  const direct = tryExtract(rawInitData);
  if (direct) return direct;
  if (rawInitData.includes('%')) {
    try {
      return tryExtract(decodeURIComponent(rawInitData)) || fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function isMaxEnvironmentHint(search = '', hash = '', referrer = ''): boolean {
  const queryPlatform = new URLSearchParams(search).get('platform');
  if (queryPlatform === 'max') return true;
  if (hasMaxHashParams(hash)) return true;
  const navHash = readNavigationHash();
  if (navHash && hasMaxHashParams(navHash)) return true;
  if (readSessionStorageSafe('WebAppData') || readSessionStorageSafe('WebAppPlatform')) return true;
  if (typeof window !== 'undefined' && (window.WebViewHandler || window.WebApp?.initData || window.WebApp?.platform)) {
    return true;
  }
  return MAX_REFERRER_RE.test(referrer);
}

export function isTelegramEnvironmentHint(search = '', hash = '', referrer = ''): boolean {
  const queryPlatform = new URLSearchParams(search).get('platform');
  if (queryPlatform === 'tg' || queryPlatform === 'telegram') return true;
  if (hasTelegramHashParams(hash)) return true;
  const navHash = readNavigationHash();
  if (navHash && hasTelegramHashParams(navHash)) return true;
  if (typeof window !== 'undefined' && (window.TelegramWebviewProxy || window.Telegram?.WebApp?.initData)) {
    return true;
  }
  return TG_REFERRER_RE.test(referrer);
}

export function detectMiniAppPlatform(
  search: string,
  tgWebApp?: TelegramWebAppApi,
  maxWebApp?: MaxWebAppApi,
  hash = '',
  referrer = '',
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
    (tgWebApp &&
      ((tgWebApp.initData && tgWebApp.initData.length > 0) ||
        (tgWebApp.platform && tgWebApp.platform !== 'unknown'))) ||
    hasTelegramHashParams(hash) ||
    TG_REFERRER_RE.test(referrer) ||
    (typeof window !== 'undefined' && Boolean(window.TelegramWebviewProxy))
  ) {
    return 'telegram';
  }

  if (
    (maxWebApp && ((maxWebApp.initData && maxWebApp.initData.length > 0) || Boolean(maxWebApp.platform))) ||
    hasMaxHashParams(hash) ||
    Boolean(readSessionStorageSafe('WebAppData') || readSessionStorageSafe('WebAppPlatform')) ||
    MAX_REFERRER_RE.test(referrer) ||
    (typeof window !== 'undefined' && Boolean(window.WebViewHandler))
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

  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const navHash = readNavigationHash();
  const hash = window.location.hash || navHash;

  const platform = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
    hash,
    referrer,
  );

  if (platform === 'telegram') {
    const tg = window.Telegram?.WebApp;
    const initData = resolvePersistedTelegramInitData(window.location.hash, navHash);
    return {
      platform: 'telegram',
      initData,
      webUserId: '',
      firstName:
        tg?.initDataUnsafe?.user?.first_name ||
        parseFirstNameFromInitData(initData, 'Гость Telegram'),
    };
  }

  if (platform === 'max') {
    const maxApp = window.WebApp;
    const initData = resolvePersistedMaxInitData(window.location.hash, navHash);
    return {
      platform: 'max',
      initData,
      webUserId: '',
      firstName:
        maxApp?.initDataUnsafe?.user?.first_name ||
        parseFirstNameFromInitData(initData, 'Гость MAX'),
    };
  }

  return {
    platform: 'web',
    initData: '',
    webUserId: getOrCreateWebUserId(),
    firstName: 'Гость сайта',
  };
}

function loadExternalSdkOnce(
  src: string,
  isReady: () => boolean,
  maxWaitMs = 550,
): Promise<void> {
  return new Promise((resolve) => {
    if (
      typeof document === 'undefined' ||
      typeof document.querySelector !== 'function' ||
      typeof document.createElement !== 'function' ||
      !document.head ||
      isReady()
    ) {
      resolve();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      const state = existing.dataset.lyuboSdkState;
      if (state === 'loaded' || state === 'error') {
        done();
        return;
      }
      existing.addEventListener('load', done, { once: true });
      existing.addEventListener('error', done, { once: true });
      window.setTimeout(done, maxWaitMs);
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.lyuboSdkState = 'loading';
    script.onload = () => {
      script.dataset.lyuboSdkState = 'loaded';
      window.dispatchEvent(new CustomEvent('lyubo:sdk-settled', { detail: { src, ok: true } }));
      done();
    };
    script.onerror = () => {
      script.dataset.lyuboSdkState = 'error';
      window.dispatchEvent(new CustomEvent('lyubo:sdk-settled', { detail: { src, ok: false } }));
      done();
    };
    document.head.appendChild(script);
    window.setTimeout(done, maxWaitMs);
  });
}

export async function ensureMiniAppSdkReady(options: { maxWaitMs?: number } = {}): Promise<void> {
  if (typeof window === 'undefined') return;
  const maxWaitMs = options.maxWaitMs ?? 550;
  const referrer = typeof document !== 'undefined' ? document.referrer || '' : '';
  const navHash = readNavigationHash();
  const effectiveHash = window.location.hash || navHash;

  if (isMaxEnvironmentHint(window.location.search, effectiveHash, referrer)) {
    const alreadyHasInitData = Boolean(resolvePersistedMaxInitData(window.location.hash, navHash));
    if (window.WebApp || alreadyHasInitData) {
      // Trigger non-blocking background SDK load (for haptics/expand) without stalling UI startup
      if (!window.WebApp) {
        void loadExternalSdkOnce(MAX_SDK_URL, () => Boolean(window.WebApp), maxWaitMs);
      }
      return;
    }
    await loadExternalSdkOnce(MAX_SDK_URL, () => Boolean(window.WebApp), maxWaitMs);
    return;
  }

  if (isTelegramEnvironmentHint(window.location.search, effectiveHash, referrer)) {
    const alreadyHasInitData = Boolean(resolvePersistedTelegramInitData(window.location.hash, navHash));
    if (window.Telegram?.WebApp || alreadyHasInitData) {
      if (!window.Telegram?.WebApp) {
        void loadExternalSdkOnce(TELEGRAM_SDK_URL, () => Boolean(window.Telegram?.WebApp), maxWaitMs);
      }
      return;
    }
    await loadExternalSdkOnce(TELEGRAM_SDK_URL, () => Boolean(window.Telegram?.WebApp), maxWaitMs);
  }
}

export function subscribeMiniAppSdkReady(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener('lyubo:sdk-settled', handler);
  return () => {
    window.removeEventListener('lyubo:sdk-settled', handler);
  };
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
  const navHash = readNavigationHash();
  const effectiveHash = window.location.hash || navHash;

  // Persist hash tokens early so any cache-busting reload preserves messenger identity
  resolvePersistedMaxInitData(window.location.hash, navHash);
  resolvePersistedTelegramInitData(window.location.hash, navHash);

  const platform = detectMiniAppPlatform(
    window.location.search,
    window.Telegram?.WebApp,
    window.WebApp,
    effectiveHash,
    referrer,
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
      void loadExternalSdkOnce(MAX_SDK_URL, () => Boolean(window.WebApp), 1200).then(() => {
        if (window.WebApp) activateMaxWebApp();
      });
    }
  }

  if (typeof document !== 'undefined') {
    const safeTop =
      platform === 'telegram'
        ? window.Telegram?.WebApp?.safeAreaInset?.top
        : platform === 'max'
          ? window.WebApp?.safeAreaInset?.top
          : undefined;
    if (typeof safeTop === 'number' && Number.isFinite(safeTop) && safeTop > 0) {
      document.documentElement.style.setProperty('--app-safe-top', `${Math.round(safeTop)}px`);
    }
  }

  return platform;
}
