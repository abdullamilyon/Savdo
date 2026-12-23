// CRM worker: alohida jarayon (API dan mustaqil). Graceful to'xtash: SIGTERM/SIGINT da tick tugaydi, pool yopiladi.
import { config, validateConfig } from '../config.js';
import { createPool } from '../db.js';
import { startCrmWorker } from './runner.js';
import { getAdapter } from './registry.js';

export function startWorkerProcess(env: NodeJS.ProcessEnv, opts: { intervalMs?: number } = {}): { stop: () => Promise<void> } {
  const problems = validateConfig(env);
  if (problems.length) throw new Error(`sozlamalar noto'g'ri: ${problems.join('; ')}`);
  const pool = createPool(config.databaseUrl);
  const stopLoop = startCrmWorker(pool, getAdapter, { intervalMs: opts.intervalMs ?? Number(env.CRM_INTERVAL_MS ?? 60_000) });
  return {
    stop: async () => {
      await stopLoop();
      await pool.end();
    },
  };
}

// Jarayon sifatida ishga tushganda (dist/crm/worker-main.js)
const isMain = process.argv[1] && process.argv[1].endsWith('worker-main.js');
if (isMain) {
  const w = startWorkerProcess(process.env);
  console.log('CRM worker ishga tushdi');
  const shutdown = async (sig: string) => {
    console.log(`CRM worker to'xtamoqda (${sig})`);
    await w.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
}
