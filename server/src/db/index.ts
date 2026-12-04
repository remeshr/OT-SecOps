import path from 'node:path';
import { config } from '../config.js';

export type Row = Record<string, any>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface Driver extends Queryable {
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'pglite' | 'pg';
}

let driver: Driver | null = null;

async function createPglite(dir?: string): Promise<Driver> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = dir === 'memory://' ? new PGlite() : new PGlite(dir ?? path.join(config.dataDir, 'pg'));
  await db.waitReady;
  // PGlite is single-connection and serialises queries/transactions internally.
  // Inside a transaction callback always use the provided handle (never the global q) to avoid waiting on itself.
  return {
    kind: 'pglite',
    query: async (sql, params) => (await db.query(sql, params as any[])).rows as any,
    exec: async (sql) => { await db.exec(sql); },
    transaction: (fn) => db.transaction(async (tx) => fn({ query: async (s, p) => (await tx.query(s, p as any[])).rows as any })),
    close: () => db.close(),
  };
}

async function createPg(url: string): Promise<Driver> {
  const pg = await import('pg');
  const pool = new pg.default.Pool({ connectionString: url, max: 20 });
  return {
    kind: 'pg',
    query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
    exec: async (sql) => { await pool.query(sql); },
    transaction: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn({ query: async (s, p) => (await client.query(s, p as any[])).rows as any });
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function initDb(opts: { memory?: boolean } = {}): Promise<Driver> {
  if (driver) return driver;
  driver = opts.memory ? await createPglite('memory://') : config.databaseUrl ? await createPg(config.databaseUrl) : await createPglite();
  return driver;
}

export function db(): Driver {
  if (!driver) throw new Error('Database not initialised');
  return driver;
}

export async function closeDb() {
  if (driver) await driver.close();
  driver = null;
}

export const q = <T = Row>(sql: string, params?: unknown[]) => db().query<T>(sql, params);
export const one = async <T = Row>(sql: string, params?: unknown[]): Promise<T | undefined> => (await db().query<T>(sql, params))[0];
export const tx = <T>(fn: (t: Queryable) => Promise<T>) => db().transaction(fn);
