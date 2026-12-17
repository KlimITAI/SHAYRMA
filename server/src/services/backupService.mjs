import fs from 'node:fs';
import path from 'node:path';
import { formatShopLocalStamp } from './shopSchedule.mjs';

const DEFAULT_KEEP_BACKUPS = 14;

/**
 * Manages consistent SQLite VACUUM INTO backups on persistent storage with rotation.
 */
export function createBackupService({
  db,
  dataDir,
  timezone = 'Asia/Novokuznetsk',
  keepCount = DEFAULT_KEEP_BACKUPS,
  nowFn = () => new Date(),
}) {
  const backupsDir = path.join(dataDir, 'backups');
  let lastBackupAt = null;
  let dailyTimer = null;

  function listBackups() {
    try {
      if (!fs.existsSync(backupsDir)) return [];
      return fs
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
    } catch {
      return [];
    }
  }

  function rotateBackups() {
    const all = listBackups();
    for (const old of all.slice(keepCount)) {
      try {
        fs.unlinkSync(old.fullPath);
      } catch {
        // Non-fatal cleanup
      }
    }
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
    const catalog = await db.getBootstrapCatalog();
    const ingredients = await db.listIngredients();
    const recipes = await db.listRecipes();
    const orders = await db.listOrders({ limit: 500 });
    fs.writeFileSync(
      dumpPath,
      JSON.stringify({ createdAt: now.toISOString(), reason: safeReason, catalog, ingredients, recipes, orders }, null, 2),
      'utf8',
    );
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

  function startNightlySchedule() {
    let lastAutoDate = null;
    dailyTimer = setInterval(async () => {
      try {
        const now = nowFn();
        const stamp = formatShopLocalStamp(now, timezone);
        // Trigger nightly backup shortly after midnight (00:05 local time or 03:xx)
        if (lastAutoDate !== stamp.dateStr && stamp.timeFilePart.startsWith('03-')) {
          lastAutoDate = stamp.dateStr;
          await createBackup('nightly');
        }
      } catch {
        // Non-fatal scheduled backup error
      }
    }, 60 * 1000);
    if (typeof dailyTimer.unref === 'function') dailyTimer.unref();
  }

  function stop() {
    if (dailyTimer) {
      clearInterval(dailyTimer);
      dailyTimer = null;
    }
  }

  return {
    createBackup,
    listBackups,
    startNightlySchedule,
    stop,
    getStats() {
      const backups = listBackups();
      return {
        backupsDir,
        lastBackupAt: lastBackupAt || backups[0]?.createdAt || null,
        count: backups.length,
      };
    },
  };
}
