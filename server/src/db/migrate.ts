import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './index.js';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

export async function migrate(log = console.log) {
  await db().exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set((await db().query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await db().transaction(async (t) => {
      // multi-statement SQL: pglite tx.query only accepts single statements, so use exec on the tx where possible
      for (const stmt of splitSql(sql)) await t.query(stmt);
      await t.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    log(`migrated ${file}`);
  }
}

/** Split SQL on semicolons that are not inside $$ blocks, quotes or comments. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inDollar = false, inQuote = false, inLineComment = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i], n = sql[i + 1];
    if (inLineComment) { if (c === '\n') { inLineComment = false; buf += c; } continue; }
    if (!inDollar && !inQuote && c === '-' && n === '-') { inLineComment = true; i++; continue; }
    if (!inQuote && c === '$' && n === '$') { inDollar = !inDollar; buf += '$$'; i++; continue; }
    if (!inDollar && c === "'") inQuote = !inQuote;
    if (!inDollar && !inQuote && c === ';') { if (buf.trim()) out.push(buf.trim()); buf = ''; continue; }
    buf += c;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}
