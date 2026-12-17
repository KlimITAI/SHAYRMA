import fs from 'node:fs';
import path from 'node:path';
import { extractConfiguredSecrets, scrubSecrets } from '../config/secrets.mjs';
import { formatShopLocalStamp } from './shopSchedule.mjs';

const VALID_REASONS = new Set([
  'error',
  'shutdown',
  'shift_open',
  'shift_close',
  'pre_migration',
  'pre_reset',
  'stock_change',
  'manual',
]);

const PROTECTED_REASONS = new Set(['error', 'pre_reset']);
const MAX_JOURNAL_BYTES = 10 * 1024 * 1024;
const MAX_ERROR_LOG_BYTES = 5 * 1024 * 1024;

function writeAtomicJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  const payload = JSON.stringify(data, null, 2);
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
}

function rotateOversizedFile(filePath, maxBytes) {
  try {
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (stat.size < maxBytes) return;
    const ext = path.extname(filePath);
    const stem = filePath.slice(0, filePath.length - ext.length);
    const rotated = `${stem}.${Date.now()}${ext}`;
    fs.renameSync(filePath, rotated);
  } catch {
    // Non-fatal rotation error
  }
}

export function isStockZeroedOrEmpty(ingredients = []) {
  if (!Array.isArray(ingredients) || ingredients.length === 0) return true;
  return ingredients.every((ing) => Number(ing.currentGrams || 0) <= 0);
}

export function hasPositiveStock(ingredients = []) {
  return Array.isArray(ingredients) && ingredients.some((ing) => Number(ing.currentGrams || 0) > 0);
}

export function createStockBlackBox({
  dataDir,
  timezone = 'Asia/Novokuznetsk',
  buildVersion = 'v.1.0',
  secrets = [],
  nowFn = () => new Date(),
}) {
  const snapshotsDir = path.join(dataDir, 'stock_snapshots');
  const latestPath = path.join(snapshotsDir, 'latest.json');
  const journalPath = path.join(dataDir, 'stock_journal.jsonl');
  const logsDir = path.join(dataDir, 'logs');
  const errorLogPath = path.join(logsDir, 'error.log');
  const secretList = Array.isArray(secrets) ? secrets : extractConfiguredSecrets(secrets);

  let latestProtectedFromZeroOverwrite = false;
  let lastSnapshotAt = null;
  let debounceTimer = null;
  let pendingSnapshotMeta = null;

  function ensureDirs() {
    fs.mkdirSync(snapshotsDir, { recursive: true });
    fs.mkdirSync(logsDir, { recursive: true });
  }

  function logError(context, err) {
    try {
      ensureDirs();
      rotateOversizedFile(errorLogPath, MAX_ERROR_LOG_BYTES);
      const stamp = formatShopLocalStamp(nowFn(), timezone);
      const cleanMessage = scrubSecrets(err, secretList);
      const line = `[${stamp.localLabel} ${timezone}] [${context}] ${cleanMessage}\n`;
      fs.appendFileSync(errorLogPath, line, 'utf8');
    } catch {
      // Never crash while writing error log
    }
  }

  function readLatestSnapshot() {
    try {
      if (!fs.existsSync(latestPath)) return null;
      const raw = fs.readFileSync(latestPath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function listSnapshots() {
    try {
      if (!fs.existsSync(snapshotsDir)) return [];
      const files = fs
        .readdirSync(snapshotsDir)
        .filter((f) => f.startsWith('stock_') && f.endsWith('.json'))
        .sort()
        .reverse();
      return files.map((fileName) => {
        const fullPath = path.join(snapshotsDir, fileName);
        const stat = fs.statSync(fullPath);
        return {
          fileName,
          fullPath,
          sizeBytes: stat.size,
          mtimeIso: stat.mtime.toISOString(),
        };
      });
    } catch {
      return [];
    }
  }

  function rotateSnapshots() {
    try {
      const allFiles = listSnapshots();
      const regular = [];
      const protectedFiles = [];

      for (const item of allFiles) {
        const m = item.fileName.match(/^stock_(\d{4}-\d{2}-\d{2})_(\d{2}-\d{2}-\d{2})_([a-z_]+)\.json$/);
        const reason = m?.[3] || 'manual';
        const dateStr = m?.[1] || '';
        if (PROTECTED_REASONS.has(reason)) {
          protectedFiles.push(item);
        } else {
          regular.push({ ...item, dateStr });
        }
      }

      const keepPaths = new Set();
      // Keep newest 50 regular snapshots
      for (const entry of regular.slice(0, 50)) {
        keepPaths.add(entry.fullPath);
      }

      // Keep 1 daily snapshot for the last 30 days
      const dailyKept = new Set();
      const cutoffDate = new Date(nowFn().getTime() - 30 * 86_400_000);
      const cutoffStr = formatShopLocalStamp(cutoffDate, timezone).dateStr;
      for (const entry of regular) {
        if (entry.dateStr && entry.dateStr >= cutoffStr && !dailyKept.has(entry.dateStr)) {
          dailyKept.add(entry.dateStr);
          keepPaths.add(entry.fullPath);
        }
      }

      for (const entry of regular) {
        if (!keepPaths.has(entry.fullPath)) {
          fs.unlinkSync(entry.fullPath);
        }
      }

      // Keep up to 50 protected snapshots (error / pre_reset)
      for (const oldProtected of protectedFiles.slice(50)) {
        fs.unlinkSync(oldProtected.fullPath);
      }
    } catch (err) {
      logError('rotateSnapshots', err);
    }
  }

  function captureSnapshot({
    reason = 'manual',
    ingredients = [],
    shiftId = null,
    shiftDate = null,
    lastOrderId = null,
    errorContext = null,
  }) {
    const safeReason = VALID_REASONS.has(reason) ? reason : 'manual';
    const now = nowFn();
    const stamp = formatShopLocalStamp(now, timezone);

    const normalizedIngredients = (ingredients || []).map((ing) => ({
      id: ing.id,
      name: ing.name,
      unit: ing.unit || 'g',
      pieceWeightGrams: Number(ing.pieceWeightGrams || 0),
      morningGrams: Number(ing.morningGrams || 0),
      addedTodayGrams: Number(ing.addedTodayGrams || 0),
      deductedTodayGrams: Number(ing.deductedTodayGrams || 0),
      manualDeductedTodayGrams: Number(ing.manualDeductedTodayGrams || 0),
      currentGrams: Number(ing.currentGrams || 0),
      warningGrams: Number(ing.warningGrams || 500),
      targetGrams: Number(ing.targetGrams || 3000),
      costPriceRubPerKg: Number(ing.costPriceRubPerKg || 0),
      shiftDate: ing.shiftDate || shiftDate || stamp.dateStr,
    }));

    const snapshot = {
      schemaVersion: 1,
      reason: safeReason,
      capturedAt: now.toISOString(),
      capturedAtLocal: stamp.localLabel,
      timezone,
      shiftId,
      shiftDate: shiftDate || normalizedIngredients[0]?.shiftDate || stamp.dateStr,
      lastOrderId,
      buildVersion,
      ...(errorContext ? { errorContext: scrubSecrets(errorContext, secretList) } : {}),
      ingredients: normalizedIngredients,
    };

    ensureDirs();
    const baseName = `stock_${stamp.dateStr}_${stamp.timeFilePart}_${safeReason}.json`;
    let filePath = path.join(snapshotsDir, baseName);
    if (fs.existsSync(filePath)) {
      filePath = path.join(snapshotsDir, `stock_${stamp.dateStr}_${stamp.timeFilePart}-${now.getMilliseconds()}_${safeReason}.json`);
    }

    writeAtomicJson(filePath, snapshot);

    // Protect existing positive latest.json against silent zeroing unless explicit shift/reset/positive
    const existingLatest = readLatestSnapshot();
    const wouldZeroOutPositiveLatest =
      latestProtectedFromZeroOverwrite ||
      (safeReason !== 'pre_reset' &&
        safeReason !== 'shift_open' &&
        existingLatest &&
        hasPositiveStock(existingLatest.ingredients) &&
        isStockZeroedOrEmpty(normalizedIngredients));

    if (!wouldZeroOutPositiveLatest) {
      writeAtomicJson(latestPath, snapshot);
    }

    lastSnapshotAt = snapshot.capturedAt;
    rotateSnapshots();
    return { snapshot, filePath, latestPath };
  }

  function appendJournalEntry({
    actor = 'system',
    reason = 'stock_change',
    orderId = null,
    shiftId = null,
    shiftDate = null,
    ingredientId,
    deltaGrams = 0,
    balanceBefore = 0,
    balanceAfter = 0,
    errorContext = null,
  }) {
    try {
      ensureDirs();
      rotateOversizedFile(journalPath, MAX_JOURNAL_BYTES);
      const now = nowFn();
      const stamp = formatShopLocalStamp(now, timezone);
      const entry = {
        timestamp: now.toISOString(),
        timestampLocal: stamp.localLabel,
        timezone,
        actor: scrubSecrets(String(actor || 'system'), secretList),
        reason: String(reason || 'stock_change'),
        orderId: orderId ?? null,
        shiftId: shiftId ?? null,
        shiftDate: shiftDate || stamp.dateStr,
        ingredientId: String(ingredientId || ''),
        deltaGrams: Math.round(Number(deltaGrams || 0) * 10) / 10,
        balanceBefore: Math.round(Number(balanceBefore || 0) * 10) / 10,
        balanceAfter: Math.round(Number(balanceAfter || 0) * 10) / 10,
        ...(errorContext ? { errorContext: scrubSecrets(errorContext, secretList) } : {}),
      };
      fs.appendFileSync(journalPath, `${JSON.stringify(entry)}\n`, 'utf8');
      return entry;
    } catch (err) {
      logError('appendJournalEntry', err);
      return null;
    }
  }

  function verifyStartupStockIntegrity(currentDbIngredients = []) {
    const latest = readLatestSnapshot();
    if (!latest) {
      return { anomalyDetected: false, snapshot: null, latestPath };
    }
    if (hasPositiveStock(latest.ingredients) && isStockZeroedOrEmpty(currentDbIngredients)) {
      latestProtectedFromZeroOverwrite = true;
      logError(
        'STARTUP_ZERO_STOCK_DETECTED',
        `DB stock is empty/zero while latest.json (${latest.capturedAtLocal}) still holds positive stock! Protection active.`,
      );
      return { anomalyDetected: true, snapshot: latest, latestPath };
    }
    latestProtectedFromZeroOverwrite = false;
    return { anomalyDetected: false, snapshot: latest, latestPath };
  }

  function scheduleDebouncedSnapshot(getStateFn, meta = {}, delayMs = 2500) {
    pendingSnapshotMeta = { ...meta };
    if (debounceTimer) return;
    debounceTimer = setTimeout(async () => {
      debounceTimer = null;
      const snapshotMeta = pendingSnapshotMeta || {};
      pendingSnapshotMeta = null;
      try {
        const state = await getStateFn();
        captureSnapshot({ reason: 'stock_change', ...snapshotMeta, ...state });
      } catch (err) {
        logError('debouncedSnapshot', err);
      }
    }, delayMs);
    if (typeof debounceTimer.unref === 'function') debounceTimer.unref();
  }

  function releaseProtectionAfterExplicitReset() {
    latestProtectedFromZeroOverwrite = false;
  }

  function getStats({ light = false } = {}) {
    return {
      snapshotsDir,
      latestPath,
      journalPath,
      errorLogPath,
      lastSnapshotAt,
      latestProtectedFromZeroOverwrite,
      snapshotCount: light ? undefined : listSnapshots().length,
    };
  }

  function readRecentJournalLines(limit = 50) {
    try {
      if (!fs.existsSync(journalPath)) return [];
      const lines = fs
        .readFileSync(journalPath, 'utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
      return lines.slice(-limit).reverse().map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return { raw: l };
        }
      });
    } catch {
      return [];
    }
  }

  return {
    captureSnapshot,
    appendJournalEntry,
    verifyStartupStockIntegrity,
    scheduleDebouncedSnapshot,
    releaseProtectionAfterExplicitReset,
    readLatestSnapshot,
    listSnapshots,
    readRecentJournalLines,
    logError,
    getStats,
  };
}
