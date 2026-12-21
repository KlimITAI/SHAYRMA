export function buildSchemaStatements(dialect) {
  const autoId = dialect === 'postgres' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';

  return [
    `CREATE TABLE IF NOT EXISTS users (
      id ${autoId},
      platform TEXT NOT NULL,
      platform_user_id TEXT NOT NULL,
      username TEXT,
      first_name TEXT NOT NULL,
      phone TEXT,
      role TEXT NOT NULL DEFAULT 'guest',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (platform, platform_user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS shop_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS menu_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      weight_grams INTEGER NOT NULL,
      price_rub INTEGER NOT NULL,
      description TEXT NOT NULL,
      removable_ingredients_json TEXT NOT NULL,
      nutrition_json TEXT NOT NULL,
      nutrition_per_portion_json TEXT NOT NULL,
      is_hit INTEGER NOT NULL DEFAULT 0,
      is_spicy INTEGER NOT NULL DEFAULT 0,
      is_hearty INTEGER NOT NULL DEFAULT 0,
      image_key TEXT NOT NULL DEFAULT 'klassika',
      image_url TEXT,
      in_stop_list INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS addons (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price_rub INTEGER NOT NULL,
      in_stop_list INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS drinks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      price_rub INTEGER NOT NULL,
      in_stop_list INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'g',
      piece_weight_grams INTEGER NOT NULL DEFAULT 0,
      morning_grams INTEGER NOT NULL DEFAULT 0,
      added_today_grams INTEGER NOT NULL DEFAULT 0,
      deducted_today_grams INTEGER NOT NULL DEFAULT 0,
      manual_deducted_grams INTEGER NOT NULL DEFAULT 0,
      current_grams INTEGER NOT NULL DEFAULT 0,
      warning_grams INTEGER NOT NULL DEFAULT 500,
      target_grams INTEGER NOT NULL DEFAULT 3000,
      actual_closing_grams INTEGER,
      shift_date TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS menu_item_recipes (
      id ${autoId},
      menu_item_id TEXT NOT NULL,
      ingredient_id TEXT NOT NULL,
      grams INTEGER NOT NULL,
      exclusion_label TEXT,
      UNIQUE (menu_item_id, ingredient_id)
    )`,
    `CREATE TABLE IF NOT EXISTS addon_recipes (
      id ${autoId},
      addon_id TEXT NOT NULL,
      ingredient_id TEXT NOT NULL,
      grams INTEGER NOT NULL,
      UNIQUE (addon_id, ingredient_id)
    )`,
    `CREATE TABLE IF NOT EXISTS inventory_movements (
      id ${autoId},
      ingredient_id TEXT NOT NULL,
      movement_type TEXT NOT NULL,
      grams_delta INTEGER NOT NULL,
      order_id INTEGER,
      actor_user_id INTEGER,
      note TEXT,
      shift_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS orders (
      id ${autoId},
      order_number INTEGER NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      user_id INTEGER,
      platform TEXT NOT NULL,
      platform_user_id TEXT NOT NULL,
      customer_name TEXT,
      phone TEXT,
      fulfillment TEXT NOT NULL,
      requested_wait_minutes INTEGER NOT NULL,
      extra_delay_minutes INTEGER NOT NULL DEFAULT 0,
      estimated_ready_at TEXT,
      comment TEXT,
      total_price_rub INTEGER NOT NULL,
      items_json TEXT NOT NULL,
      inventory_deducted INTEGER NOT NULL DEFAULT 0,
      staff_notifications_json TEXT,
      shift_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      accepted_at TEXT,
      ready_at TEXT,
      cancelled_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS shifts (
      id ${autoId},
      shift_date TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'open',
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      closed_by_user_id INTEGER,
      open_note TEXT,
      close_note TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS staff_link_codes (
      code TEXT PRIMARY KEY,
      target_role TEXT NOT NULL DEFAULT 'cook',
      target_name TEXT,
      created_by_user_id INTEGER,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      used_by_platform TEXT,
      used_by_user_id INTEGER,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auth_challenges (
      challenge_id TEXT PRIMARY KEY,
      platform TEXT,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      blocked_until TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auth_codes (
      id ${autoId},
      code TEXT NOT NULL,
      challenge_id TEXT,
      platform TEXT NOT NULL,
      platform_user_id TEXT NOT NULL,
      username TEXT,
      first_name TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      used_at TEXT,
      invalidated_at TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auth_sessions (
      id ${autoId},
      token_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      platform TEXT NOT NULL,
      platform_user_id TEXT NOT NULL,
      username TEXT,
      first_name TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_platform_user ON orders (platform, platform_user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_movements_shift ON inventory_movements (shift_date, ingredient_id)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_shift_status ON orders (shift_date, status)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders (user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_users_role ON users (role)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_codes_user ON auth_codes (platform, platform_user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_codes_lookup ON auth_codes (platform, code, used_at, invalidated_at)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id, revoked_at)`,
  ];
}

const INGREDIENT_MIGRATION_COLUMNS = [
  ['piece_weight_grams', 'INTEGER NOT NULL DEFAULT 0'],
  ['manual_deducted_grams', 'INTEGER NOT NULL DEFAULT 0'],
  ['warning_grams', 'INTEGER NOT NULL DEFAULT 500'],
  ['target_grams', 'INTEGER NOT NULL DEFAULT 3000'],
  ['actual_closing_grams', 'INTEGER'],
  ['cost_price_rub_per_kg', 'INTEGER NOT NULL DEFAULT 0'],
  ['low_alert_active', 'INTEGER NOT NULL DEFAULT 0'],
];

const ORDER_MIGRATION_COLUMNS = [
  ['idempotency_key', 'TEXT'],
  ['payment_method', "TEXT DEFAULT 'cash'"],
  ['shift_id', 'INTEGER'],
  ['cancel_stock_action', 'TEXT'],
  ['cost_total_kopeks', 'INTEGER NOT NULL DEFAULT 0'],
  ['pending_alert_sent_at', 'TEXT'],
  ['auto_closed', 'INTEGER NOT NULL DEFAULT 0'],
  ['issued_at', 'TEXT'],
  ['cancel_reason', 'TEXT'],
  ['customer_username', 'TEXT'],
];

const USER_MIGRATION_COLUMNS = [
  ['linked_telegram_id', 'TEXT'],
  ['linked_max_id', 'TEXT'],
  ['saved_name', 'TEXT'],
  ['is_blocked', 'INTEGER NOT NULL DEFAULT 0'],
  ['blocked_reason', 'TEXT'],
  ['blocked_at', 'TEXT'],
];

async function listMissingColumns(sql, tableSpecs) {
  const missing = [];
  for (const [tableName, columns] of tableSpecs) {
    let existingNames;
    if (sql.dialect === 'postgres') {
      const rows = await sql.all(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ?`,
        [tableName],
      );
      existingNames = new Set(rows.map((c) => c.column_name));
    } else {
      const rows = await sql.all(`PRAGMA table_info(${tableName})`);
      existingNames = new Set(rows.map((c) => c.name));
    }
    for (const [col, def] of columns) {
      if (!existingNames.has(col)) {
        missing.push([tableName, col, def]);
      }
    }
  }
  return missing;
}

/**
 * Safely adds newer schema columns & indexes to existing SQLite / PostgreSQL databases without data loss.
 */
export async function ensureSchemaMigrations(sql, { beforeMigrate = null } = {}) {
  const tableSpecs = [
    ['ingredients', INGREDIENT_MIGRATION_COLUMNS],
    ['orders', ORDER_MIGRATION_COLUMNS],
    ['users', USER_MIGRATION_COLUMNS],
  ];
  const missingColumns = await listMissingColumns(sql, tableSpecs);

  if (missingColumns.length > 0 && typeof beforeMigrate === 'function') {
    await beforeMigrate();
  }

  for (const [tableName, col, def] of missingColumns) {
    if (sql.dialect === 'postgres') {
      await sql.exec(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    } else {
      await sql.exec(`ALTER TABLE ${tableName} ADD COLUMN ${col} ${def}`);
    }
  }

  const postMigrationIndexes = [
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency ON orders (idempotency_key)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_shift_id ON orders (shift_id)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_status_ready ON orders (status, ready_at)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_platform_created ON orders (platform, platform_user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_users_linked_tg ON users (linked_telegram_id)`,
    `CREATE INDEX IF NOT EXISTS idx_users_linked_max ON users (linked_max_id)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_codes_user ON auth_codes (platform, platform_user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_codes_lookup ON auth_codes (platform, code, used_at, invalidated_at)`,
    `CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id, revoked_at)`,
  ];
  for (const idxSql of postMigrationIndexes) {
    await sql.exec(idxSql);
  }

  await sql.run(
    `UPDATE ingredients
     SET unit = 'pcs', piece_weight_grams = 90
     WHERE id = 'lavash' AND piece_weight_grams = 0`,
  );
}
