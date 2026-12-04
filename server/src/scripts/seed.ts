import { closeDb, initDb, one } from '../db/index.js';
import { migrate } from '../db/migrate.js';
import { seedDemo } from '../seed/demo.js';

await initDb();
await migrate();
if (await one(`SELECT 1 FROM organizations WHERE is_demo`)) {
  console.log('Demo organisation already exists. Run "npm run reset" to rebuild it.');
} else {
  await seedDemo();
  console.log('Demo data seeded.');
}
await closeDb();
