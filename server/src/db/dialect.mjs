import fs from 'node:fs';
import path from 'node:path';

function toPgPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function createSqliteExecutor(sqlite) {
  return {
    dialect: 'sqlite',
    async get(sql, params = []) {
      return sqlite.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      const result = sqlite.prepare(sql).run(...params);
      return {
        lastInsertRowid: result.lastInsertRowid === undefined ? undefined : Number(result.lastInsertRowid),
        changes: result.changes ?? 0,
      };
    },
    async exec(sql) {
      sqlite.exec(sql);
    },
  };
}

function createPgExecutor(client) {
  return {
    dialect: 'postgres',
    async get(sql, params = []) {
      const res = await client.query(toPgPlaceholders(sql), params);
      return res.rows[0];
    },
    async all(sql, params = []) {
      const res = await client.query(toPgPlaceholders(sql), params);
      return res.rows;
    },
    async run(sql, params = []) {
      const res = await client.query(toPgPlaceholders(sql), params);
      return {
        lastInsertRowid: res.rows?.[0]?.id !== undefined ? Number(res.rows[0].id) : undefined,
        changes: res.rowCount ?? 0,
      };
    },
    async exec(sql) {
      await client.query(sql);
    },
  };
}

/**
 * Opens either built-in SQLite (file:...) or PostgreSQL (postgres://...) with a shared async API.
 */
export async function openSqlAdapter(databaseUrl) {
  if (databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl)) {
    const pgMod = await import('pg');
    const Pool = pgMod.default?.Pool || pgMod.Pool;
    const ssl = /sslmode=require|render\.com/i.test(databaseUrl)
      ? { rejectUnauthorized: false }
      : undefined;
    const pool = new Pool({ connectionString: databaseUrl, ssl });
    const rootExec = createPgExecutor(pool);

    return {
      ...rootExec,
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(createPgExecutor(client));
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
      async close() {
        await pool.end();
      },
    };
  }

  const { DatabaseSync } = await import('node:sqlite');
  const filePath = databaseUrl.replace(/^file:/i, '');
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const sqlite = new DatabaseSync(filePath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  const rootExec = createSqliteExecutor(sqlite);

  return {
    ...rootExec,
    async transaction(fn) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(rootExec);
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    async close() {
      sqlite.close();
    },
  };
}
