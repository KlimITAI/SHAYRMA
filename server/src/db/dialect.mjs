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
    const ssl = /sslmode=require/i.test(databaseUrl)
      ? { rejectUnauthorized: false }
      : undefined;
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      statement_timeout: 15000,
    });
    const rootExec = createPgExecutor(pool);

    return {
      ...rootExec,
      filePath: null,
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
      async backupToFile() {
        return { supported: false, reason: 'SQLite binary backup only applies to file SQLite DBs' };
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
  // Keep initial busy_timeout brief so WAL lock retries yield to the async event loop instead of freezing startup synchronously.
  sqlite.exec('PRAGMA busy_timeout = 250;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA temp_store = MEMORY;');

  let walEnabled = false;
  let lastWalErr = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      sqlite.exec('PRAGMA journal_mode = WAL;');
      walEnabled = true;
      break;
    } catch (err) {
      lastWalErr = err;
      const msg = String(err?.message || err || '');
      const isLockErr = /busy|locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(msg);
      if (isLockErr && attempt < 7) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  if (!walEnabled && lastWalErr) {
    console.warn(
      `[db] WAL journal mode unavailable on startup (${lastWalErr?.message || lastWalErr}), falling back to DELETE journal mode`,
    );
    sqlite.exec('PRAGMA journal_mode = DELETE;');
  }

  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec('PRAGMA synchronous = NORMAL;');
  if (walEnabled) {
    sqlite.exec('PRAGMA wal_autocheckpoint = 1000;');
  }
  const rootExec = createSqliteExecutor(sqlite);
  let sqliteLockChain = Promise.resolve();

  function withSqliteLock(task) {
    const run = sqliteLockChain.then(task, task);
    sqliteLockChain = run.catch(() => undefined);
    return run;
  }

  return {
    ...rootExec,
    filePath: filePath === ':memory:' ? null : path.resolve(filePath),
    async transaction(fn) {
      return withSqliteLock(async () => {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(rootExec);
          sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          try {
            sqlite.exec('ROLLBACK');
          } catch {
            // Ignore rollback error if transaction was already closed
          }
          throw error;
        }
      });
    },
    async backupToFile(destFilePath) {
      return withSqliteLock(async () => {
        const target = path.resolve(destFilePath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const escaped = target.replace(/'/g, "''");
        sqlite.exec(`VACUUM INTO '${escaped}'`);
        return { supported: true, filePath: target };
      });
    },
    async close() {
      try {
        sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // Ignore checkpoint errors on read-only or in-memory handles
      }
      sqlite.close();
    },
  };
}
