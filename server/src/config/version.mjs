import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolves the active frontend build version from local dist/version.json or remote static hosting manifest.
 */
export function createVersionResolver({ frontendDistDir, config, fetchFn = globalThis.fetch }) {
  const startupTimestamp = String(config?.buildTimestamp || Date.now());
  let cachedLocal = null;
  let cachedLocalAt = 0;
  let cachedRemote = null;
  let cachedRemoteAt = 0;

  function readLocalBuildInfo() {
    const now = Date.now();
    if (cachedLocal && now - cachedLocalAt < 10_000) {
      return cachedLocal;
    }
    if (frontendDistDir) {
      try {
        const manifestPath = path.join(frontendDistDir, 'version.json');
        if (fs.existsSync(manifestPath)) {
          const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          if (parsed?.version && parsed?.buildTimestamp) {
            cachedLocal = {
              version: String(parsed.version),
              buildTimestamp: String(parsed.buildTimestamp),
            };
            cachedLocalAt = now;
            return cachedLocal;
          }
        }
      } catch {
        // Fallback to startup timestamp if dist manifest is malformed or mid-build
      }
    }
    cachedLocal = {
      version: `v.1.0.${startupTimestamp}`,
      buildTimestamp: startupTimestamp,
    };
    cachedLocalAt = now;
    return cachedLocal;
  }

  function resolveRemoteManifestUrl() {
    const miniUrl = String(config?.miniAppUrl || '').trim();
    if (!miniUrl || !/^https?:\/\//i.test(miniUrl)) return null;
    if (config?.botMode === 'none') return null;

    try {
      const parsed = new URL(miniUrl);
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') return null;
      if (config?.publicUrl && new URL(config.publicUrl).origin === parsed.origin) return null;
      if (!parsed.hostname.endsWith('.github.io')) return null;
      const basePath = parsed.pathname.endsWith('/')
        ? parsed.pathname
        : parsed.pathname.replace(/[^/]*$/, '');
      return `${parsed.origin}${basePath}version.json`;
    } catch {
      return null;
    }
  }

  async function getActiveVersionInfo() {
    const localInfo = readLocalBuildInfo();
    const remoteUrl = resolveRemoteManifestUrl();
    if (!remoteUrl || !fetchFn) {
      return localInfo;
    }

    const now = Date.now();
    if (cachedRemote && now - cachedRemoteAt < 15000) {
      return cachedRemote;
    }

    try {
      const res = await fetchFn(`${remoteUrl}?_=${now}`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const parsed = await res.json();
        if (parsed?.version && parsed?.buildTimestamp) {
          cachedRemote = {
            version: String(parsed.version),
            buildTimestamp: String(parsed.buildTimestamp),
          };
          cachedRemoteAt = now;
          return cachedRemote;
        }
      }
    } catch {
      // Non-fatal: fallback cleanly to local dist manifest or last known remote manifest
    }

    return cachedRemote || localInfo;
  }

  function getCachedVersionInfo() {
    return cachedRemote || readLocalBuildInfo();
  }

  return {
    readLocalBuildInfo,
    getActiveVersionInfo,
    getCachedVersionInfo,
  };
}
