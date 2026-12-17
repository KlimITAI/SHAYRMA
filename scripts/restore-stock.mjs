import fs from 'node:fs';
import path from 'node:path';
import { loadServerEnv, readServerConfig } from '../server/src/config/env.mjs';
import { createDatabase } from '../server/src/db/database.mjs';
import { createStockBlackBox } from '../server/src/services/stockBlackBox.mjs';

function parseCliArgs(argv) {
  const args = {
    apply: false,
    dryRun: true,
    snapshotPath: '',
    dataDir: '',
    dbUrl: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--apply' || token === '--yes') {
      args.apply = true;
      args.dryRun = false;
    } else if (token === '--dry-run') {
      args.dryRun = true;
      args.apply = false;
    } else if (token === '--snapshot' && argv[i + 1]) {
      args.snapshotPath = argv[++i];
    } else if (token === '--data-dir' && argv[i + 1]) {
      args.dataDir = argv[++i];
    } else if (token === '--db' && argv[i + 1]) {
      args.dbUrl = argv[++i];
    }
  }
  return args;
}

export async function runRestoreCli(argv = process.argv.slice(2)) {
  loadServerEnv();
  const baseConfig = readServerConfig();
  const opts = parseCliArgs(argv);

  const dataDir = path.resolve(opts.dataDir || baseConfig.dataDir);
  const databaseUrl = opts.dbUrl || baseConfig.databaseUrl;

  const blackBox = createStockBlackBox({
    dataDir,
    timezone: baseConfig.shop.timezone,
    buildVersion: baseConfig.buildTimestamp,
  });

  const targetPath = opts.snapshotPath
    ? path.resolve(opts.snapshotPath)
    : blackBox.getStats().latestPath;

  if (!fs.existsSync(targetPath)) {
    throw new Error(`Снимок не найден: ${targetPath}`);
  }

  const snapshot = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
  if (!Array.isArray(snapshot.ingredients) || snapshot.ingredients.length === 0) {
    throw new Error(`Снимок пуст или повреждён: ${targetPath}`);
  }

  const db = await createDatabase({
    databaseUrl,
    adminIds: baseConfig.adminIds,
    shopConfig: baseConfig.shop,
    blackBox,
  });

  try {
    const current = await db.listIngredients();
    const curMap = new Map(current.map((i) => [i.id, i]));
    const rows = snapshot.ingredients
      .filter((s) => curMap.has(s.id))
      .map((s) => {
        const cur = curMap.get(s.id);
        const afterGrams = Math.round(Number(s.currentGrams || 0));
        return {
          id: cur.id,
          name: cur.name,
          beforeGrams: cur.currentGrams,
          afterGrams,
          deltaGrams: afterGrams - cur.currentGrams,
        };
      });

    console.log(`Снимок: ${targetPath}`);
    console.log(`Время снимка: ${snapshot.capturedAtLocal || snapshot.capturedAt} · Причина: ${snapshot.reason}`);
    console.table(
      rows.map((r) => ({
        ID: r.id,
        Ингредиент: r.name,
        'Было (г)': r.beforeGrams,
        'Станет (г)': r.afterGrams,
        'Дельта (г)': r.deltaGrams >= 0 ? `+${r.deltaGrams}` : r.deltaGrams,
      })),
    );

    if (!opts.apply) {
      console.log('Режим --dry-run: база данных не изменялась. Для применения запустите с --apply');
      return { dryRun: true, rows };
    }

    const res = await db.restoreStockFromSnapshot({
      snapshotIngredients: snapshot.ingredients,
      reason: path.basename(targetPath),
    });
    console.log(`Восстановлено позиций: ${res.applied.length}. Создан страховочный снимок pre_reset.`);
    return { dryRun: false, rows: res.applied };
  } finally {
    await db.close();
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).toLowerCase();

if (isEntrypoint) {
  runRestoreCli().catch((err) => {
    console.error('Ошибка restore-stock:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
