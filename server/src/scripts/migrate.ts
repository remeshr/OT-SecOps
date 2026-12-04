import { closeDb, initDb } from '../db/index.js';
import { migrate } from '../db/migrate.js';

await initDb();
await migrate();
await closeDb();
