import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let dbInstance = null;
let dbMode = 'uninitialized';

export async function initDb({ databaseUrl = process.env.DATABASE_URL, dataDir } = {}) {
  if (dbInstance) return dbInstance;

  if (databaseUrl) {
    let useSsl = false;
    if (process.env.PGSSLMODE !== 'disable') {
      try {
        const { hostname } = new URL(databaseUrl);
        useSsl = !['localhost', '127.0.0.1', '::1', 'postgres'].includes(hostname);
      } catch {
        useSsl = false;
      }
    }
    const pool = new pg.Pool({
      connectionString: databaseUrl,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    await pool.query('SELECT 1');
    dbInstance = {
      mode: 'pg',
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
      transaction: async (fn) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const res = await fn({
            query: (text, params) => client.query(text, params),
          });
          await client.query('COMMIT');
          return res;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
    dbMode = 'pg';
  } else {
    // Embedded real PostgreSQL (PGlite) for zero-friction local dev and tests
    const pglite = new PGlite(dataDir || undefined);
    await pglite.waitReady;
    dbInstance = {
      mode: 'pglite',
      query: (text, params = []) => pglite.query(text, params),
      exec: (sql) => pglite.exec(sql),
      transaction: async (fn) => {
        return pglite.transaction(async (tx) => {
          return fn({
            query: (text, params = []) => tx.query(text, params),
          });
        });
      },
      close: () => pglite.close(),
    };
    dbMode = 'pglite';
  }

  return dbInstance;
}

export async function migrate() {
  const db = await initDb();
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  await db.exec(schemaSql);
  return db;
}

export function getDb() {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDb() or migrate() first.');
  }
  return dbInstance;
}

export function getDbMode() {
  return dbMode;
}

export async function closeDb() {
  if (dbInstance) {
    await dbInstance.close();
    dbInstance = null;
    dbMode = 'uninitialized';
  }
}
