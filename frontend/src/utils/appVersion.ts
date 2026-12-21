export { DEVELOPER_CREDIT, getDeveloperCreditLine } from './developerCredit';

export const BUILD_TIMESTAMP: string =
  typeof __BUILD_TIMESTAMP__ !== 'undefined' && __BUILD_TIMESTAMP__
    ? __BUILD_TIMESTAMP__
    : 'dev';

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
    ? __APP_VERSION__
    : `v.1.0.${BUILD_TIMESTAMP}`;

export interface RemoteVersionInfo {
  version: string;
  buildTimestamp: string;
}

const RELOAD_GUARD_KEY = 'lyubo_reloaded_for_version';

export async function clearClientCachesAndWorkers(): Promise<void> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    } catch {
      // Ignore restricted WebView Service Worker errors
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const names = await window.caches.keys();
      await Promise.all(names.map((name) => window.caches.delete(name)));
    } catch {
      // Ignore restricted WebView Cache Storage errors
    }
  }
}

export function buildCacheBustedHref(currentHref: string, versionTag: string): string {
  try {
    const parsed = new URL(currentHref);
    parsed.searchParams.set('v', versionTag);
    return parsed.toString();
  } catch {
    return currentHref;
  }
}

export function wasReloadAttemptedForVersion(targetVersion: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(RELOAD_GUARD_KEY) === targetVersion;
  } catch {
    return false;
  }
}

export function markReloadAttemptedForVersion(targetVersion: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, targetVersion);
  } catch {
    // Ignore storage errors
  }
}

export function clearReloadAttemptMarker(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Fetches same-origin static version manifest when the API sits on another host (CDN + tunnel mode).
 */
export async function fetchOriginVersionManifest(): Promise<RemoteVersionInfo | null> {
  if (typeof window === 'undefined') return null;
  try {
    const manifestUrl = new URL('./version.json', window.location.href);
    manifestUrl.searchParams.set('_', String(Date.now()));
    const res = await fetch(manifestUrl.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<RemoteVersionInfo>;
    if (!data?.version) return null;
    return {
      version: String(data.version),
      buildTimestamp: String(data.buildTimestamp || data.version),
    };
  } catch {
    return null;
  }
}

/**
 * Compares the baked bundle version against server / origin manifests and purges caches + triggers a hard reload if stale.
 */
export async function checkAndReloadIfStale(
  fetchBackendVersion: () => Promise<RemoteVersionInfo | null>,
  options: { isCrossOriginApi: boolean } = { isCrossOriginApi: false },
): Promise<boolean> {
  if (typeof window === 'undefined' || BUILD_TIMESTAMP === 'dev') {
    return false;
  }

  let latest: RemoteVersionInfo | null = null;
  if (options.isCrossOriginApi) {
    latest = (await fetchOriginVersionManifest()) || (await fetchBackendVersion());
  } else {
    latest = await fetchBackendVersion();
  }

  if (!latest?.version || latest.version === APP_VERSION) {
    clearReloadAttemptMarker();
    return false;
  }

  if (wasReloadAttemptedForVersion(latest.version)) {
    return false;
  }

  markReloadAttemptedForVersion(latest.version);
  await clearClientCachesAndWorkers();

  const nextHref = buildCacheBustedHref(window.location.href, latest.buildTimestamp || String(Date.now()));
  if (nextHref !== window.location.href) {
    window.location.replace(nextHref);
  } else {
    window.location.reload();
  }
  return true;
}
