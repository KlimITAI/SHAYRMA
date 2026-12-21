import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatShopLocalStamp, getZonedParts } from './shopSchedule.mjs';

const DEFAULT_KEEP_BACKUPS = 14;

const REASON_LABELS = {
  manual: 'ручной запрос из админки',
  shift_close: 'закрытие смены',
  daily_2355: 'ежедневный автобэкап 23:55',
  nightly: 'ночной автобэкап',
};

/**
 * Manages consistent SQLite VACUUM INTO backups on persistent storage with rotation and optional Telegram export.
 */
export function createBackupService({
  db,
  dataDir,
  notifications = null,
  blackBox = null,
  backupChatId = '',
  timezone = 'Asia/Novokuznetsk',
  keepCount = DEFAULT_KEEP_BACKUPS,
  nowFn = () => new Date(),
}) {
  const backupsDir = path.join(dataDir, 'backups');
  let lastBackupAt = null;
  let lastExternalBackupAt = null;
  let cachedBackupCount = 0;
  let dailyTimer = null;
  let externalExportInFlight = null;

  function listBackups() {
    try {
      if (!fs.existsSync(backupsDir)) return [];
      const rows = fs
        .readdirSync(backupsDir)
        .filter((f) => f.startsWith('lyubo-') && (f.endsWith('.db') || f.endsWith('.json')))
        .sort()
        .reverse()
        .map((fileName) => {
          const fullPath = path.join(backupsDir, fileName);
          const stat = fs.statSync(fullPath);
          return {
            fileName,
            fullPath,
            sizeBytes: stat.size,
            createdAt: stat.mtime.toISOString(),
          };
        });
      cachedBackupCount = rows.length;
      if (!lastBackupAt && rows[0]?.createdAt) {
        lastBackupAt = rows[0].createdAt;
      }
      return rows;
    } catch {
      return [];
    }
  }

  function rotateBackups() {
    const all = listBackups();
    for (const old of all.slice(keepCount)) {
      try {
        fs.unlinkSync(old.fullPath);
        cachedBackupCount = Math.max(0, cachedBackupCount - 1);
      } catch {
        // Non-fatal cleanup
      }
    }
  }

  // Defer initial backup directory scan until after HTTP server startup to keep cold boot fast on network mounts.
  let warmupTimer = setImmediate(() => {
    warmupTimer = null;
    listBackups();
  });
  if (typeof warmupTimer.unref === 'function') warmupTimer.unref();

  async function buildLogicalDumpPayload(now, safeReason) {
    const [catalog, ingredients, recipes, orders] = await Promise.all([
      db.getBootstrapCatalog(),
      db.listIngredients(),
      db.listRecipes(),
      db.listOrders({ limit: 500 }),
    ]);
    return JSON.stringify(
      { createdAt: now.toISOString(), reason: safeReason, catalog, ingredients, recipes, orders },
      null,
      2,
    );
  }

  async function createBackup(reason = 'manual') {
    fs.mkdirSync(backupsDir, { recursive: true });
    const now = nowFn();
    const stamp = formatShopLocalStamp(now, timezone);
    const safeReason = String(reason || 'manual').replace(/[^a-z0-9_-]/gi, '');
    const dbPath = path.join(backupsDir, `lyubo-${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}.db`);

    const result = await db.backupDatabaseToFile(dbPath);
    if (result?.supported) {
      lastBackupAt = now.toISOString();
      rotateBackups();
      return {
        ok: true,
        filePath: result.filePath,
        fileName: path.basename(result.filePath),
        sizeBytes: fs.statSync(result.filePath).size,
        createdAt: lastBackupAt,
      };
    }

    // Fallback logical JSON dump for PostgreSQL or in-memory SQLite
    const dumpPath = path.join(backupsDir, `lyubo-${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}.json`);
    const dumpText = await buildLogicalDumpPayload(now, safeReason);
    fs.writeFileSync(dumpPath, dumpText, 'utf8');
    lastBackupAt = now.toISOString();
    rotateBackups();
    return {
      ok: true,
      filePath: dumpPath,
      fileName: path.basename(dumpPath),
      sizeBytes: fs.statSync(dumpPath).size,
      createdAt: lastBackupAt,
    };
  }

  async function exportBackupToTelegram({
    reason = 'manual',
    targetChatId = backupChatId,
    forceAdminsFallback = false,
    captionMeta = null,
  } = {}) {
    const cleanTargetChat = String(targetChatId || '').trim();
    if (!cleanTargetChat && !forceAdminsFallback) {
      return { ok: true, skipped: true, sentCount: 0, fileName: null };
    }
    if (!notifications) {
      return { ok: false, skipped: true, sentCount: 0, fileName: null };
    }
    if (externalExportInFlight) {
      return externalExportInFlight;
    }

    externalExportInFlight = (async () => {
      const now = nowFn();
      const stamp = formatShopLocalStamp(now, timezone);
      const safeReason = String(reason || 'manual').replace(/[^a-z0-9_-]/gi, '');
      const tempPrefix = `lyubo-tg-${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}_${process.pid}`;
      const tmpDbPath = path.join(os.tmpdir(), `${tempPrefix}.db`);
      let tmpDumpPath = null;
      let activeTempPath = tmpDbPath;
      let exportFileName = `lyubo-${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}.db`;

      try {
        const result = await db.backupDatabaseToFile(tmpDbPath);
        if (!result?.supported) {
          tmpDumpPath = path.join(os.tmpdir(), `${tempPrefix}.json`);
          const dumpText = await buildLogicalDumpPayload(now, safeReason);
          fs.writeFileSync(tmpDumpPath, dumpText, 'utf8');
          activeTempPath = tmpDumpPath;
          exportFileName = `lyubo-${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}.json`;
        }

        const dbBuffer = fs.readFileSync(activeTempPath);
        const dayStats =
          captionMeta ||
          (db.getDayBackupSummary ? await db.getDayBackupSummary(stamp.dateStr).catch(() => null) : null);
        const ordersCount = Number(dayStats?.ordersCount || 0);
        const revenueRub = Math.round(Number(dayStats?.totalRevenueRub || 0));
        const dateLabel = dayStats?.shiftDate || stamp.dateStr;
        const reasonLabel = REASON_LABELS[safeReason] || safeReason;

        const dbCaption = [
          `💾 Бэкап БД «Любо-Шаурма» (${dateLabel}, ${reasonLabel})`,
          `📦 Заказов за день: ${ordersCount} · Выручка: ${revenueRub} ₽ (${Math.round(dbBuffer.length / 1024)} КБ)`,
        ].join('\n');

        let latestBuffer = null;
        const latestPath = blackBox?.getStats?.({ light: true })?.latestPath;
        if (latestPath && fs.existsSync(latestPath)) {
          latestBuffer = fs.readFileSync(latestPath);
        }

        let sentCount = 0;
        if (cleanTargetChat) {
          const okDb = await notifications.sendDocumentToChat({
            chatId: cleanTargetChat,
            filename: exportFileName,
            buffer: dbBuffer,
            caption: dbCaption,
          });
          if (latestBuffer) {
            await notifications.sendDocumentToChat({
              chatId: cleanTargetChat,
              filename: `blackbox-latest-${dateLabel}.json`,
              buffer: latestBuffer,
              caption: `📦 Снимок склада «Чёрный ящик» (latest.json) · ${dateLabel}`,
            });
          }
          sentCount = okDb ? 1 : 0;
        } else if (forceAdminsFallback) {
          const res = await notifications.sendDocumentToTelegramAdmins({
            filename: exportFileName,
            buffer: dbBuffer,
            caption: dbCaption,
          });
          if (latestBuffer) {
            await notifications.sendDocumentToTelegramAdmins({
              filename: `blackbox-latest-${dateLabel}.json`,
              buffer: latestBuffer,
              caption: `📦 Снимок склада «Чёрный ящик» (latest.json) · ${dateLabel}`,
            });
          }
          sentCount = Number(res?.sentCount || 0);
        }

        if (sentCount > 0) {
          lastExternalBackupAt = now.toISOString();
        }
        return {
          ok: true,
          skipped: false,
          sentCount,
          fileName: exportFileName,
          blackBoxIncluded: Boolean(latestBuffer),
        };
      } finally {
        fs.rmSync(tmpDbPath, { force: true });
        if (tmpDumpPath) {
          fs.rmSync(tmpDumpPath, { force: true });
        }
        externalExportInFlight = null;
      }
    })();

    return externalExportInFlight;
  }

  function startDailySchedule(intervalMs = 60 * 1000) {
    let lastDailyExportDate = null;
    let lastNightBackupDate = null;

    dailyTimer = setInterval(async () => {
      try {
        const now = nowFn();
        const parts = getZonedParts(now, timezone);

        if (lastDailyExportDate !== parts.dateStr && parts.hour === 23 && parts.minute >= 55) {
          lastDailyExportDate = parts.dateStr;
          await createBackup('daily_2355');
          if (backupChatId) {
            await exportBackupToTelegram({ reason: 'daily_2355', targetChatId: backupChatId });
          }
        }

        if (lastNightBackupDate !== parts.dateStr && parts.hour === 3) {
          lastNightBackupDate = parts.dateStr;
          await createBackup('nightly');
        }
      } catch {
        // Non-fatal scheduled backup error
      }
    }, intervalMs);
    if (typeof dailyTimer.unref === 'function') dailyTimer.unref();
  }

  function stop() {
    if (warmupTimer) {
      clearImmediate(warmupTimer);
      warmupTimer = null;
    }
    if (dailyTimer) {
      clearInterval(dailyTimer);
      dailyTimer = null;
    }
  }

  return {
    createBackup,
    exportBackupToTelegram,
    listBackups,
    startDailySchedule,
    startNightlySchedule: startDailySchedule,
    stop,
    getStats({ light = false } = {}) {
      if (!light) {
        listBackups();
      }
      return {
        backupsDir,
        lastBackupAt,
        lastExternalBackupAt,
        count: cachedBackupCount,
      };
    },
  };
}
