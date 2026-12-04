import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

// Removes the embedded database and generated files. For an external PostgreSQL, drop and recreate the database instead.
if (config.databaseUrl) {
  console.error('DATABASE_URL is set: reset refuses to touch an external database. Drop it manually.');
  process.exit(1);
}
for (const p of [path.join(config.dataDir, 'pg'), config.storageDir]) fs.rmSync(p, { recursive: true, force: true });
console.log('Embedded database and storage removed. Start the server (or run "npm run seed") to recreate.');
