import { buildApp } from './app.js';
import { config } from './config.js';
import { initDb } from './db/index.js';
import { migrate } from './db/migrate.js';
import { startWorker } from './jobs/queue.js';
import { periodicTasks } from './services/periodic.js';
import { ensureBootstrap } from './seed/bootstrap.js';

async function main() {
  const db = await initDb();
  await migrate();
  await ensureBootstrap();
  const app = await buildApp({ logger: false });
  startWorker(periodicTasks);
  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`OT Security Operations API listening on http://localhost:${config.port} (${db.kind}${config.demoMode ? ', demo mode' : ''})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
