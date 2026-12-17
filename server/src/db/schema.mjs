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
    `CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_platform_user ON orders (platform, platform_user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_movements_shift ON inventory_movements (shift_date, ingredient_id)`,
  ];
}

const INGREDIENT_MIGRATION_COLUMNS = [
  ['piece_weight_grams', 'INTEGER NOT NULL DEFAULT 0'],
  ['manual_deducted_grams', 'INTEGER NOT NULL DEFAULT 0'],
  ['warning_grams', 'INTEGER NOT NULL DEFAULT 500'],
  ['target_grams', 'INTEGER NOT NULL DEFAULT 3000'],
  ['actual_closing_grams', 'INTEGER'],
];

/**
 * Safely adds newer inventory columns to existing SQLite / PostgreSQL databases without data loss.
 */
export async function ensureSchemaMigrations(sql) {
  if (sql.dialect === 'postgres') {
    for (const [col, def] of INGREDIENT_MIGRATION_COLUMNS) {
      await sql.exec(`ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS ${col} ${def}`);
    }
  } else {
    const existingCols = await sql.all(`PRAGMA table_info(ingredients)`);
    const colNames = new Set(existingCols.map((c) => c.name));
    for (const [col, def] of INGREDIENT_MIGRATION_COLUMNS) {
      if (!colNames.has(col)) {
        await sql.exec(`ALTER TABLE ingredients ADD COLUMN ${col} ${def}`);
      }
    }
  }

  await sql.run(
    `UPDATE ingredients
     SET unit = 'pcs', piece_weight_grams = 90
     WHERE id = 'lavash' AND piece_weight_grams = 0`,
  );
}
