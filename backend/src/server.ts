import { startNotifyLoop } from './notify.js';
import { config, validateConfig } from './config.js';
import { buildApp } from './app.js';
import { createPool } from './db.js';
import { startBroadcastWorker } from './broadcast.js';
import { startCrmWorker } from './crm/runner.js';
import { getAdapter } from './crm/registry.js';

const problems = validateConfig(process.env);
if (problems.length) {
  console.error(`sozlamalar noto'g'ri:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
const pool = createPool(config.databaseUrl);
const app = buildApp({
  pool,
  botToken: config.botToken,
  sessionTtlHours: config.sessionTtlHours,
  initDataMaxAgeSec: config.initDataMaxAgeSec,
  trustProxy: config.trustProxy,
  notifications: 'on',
  corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
});
startNotifyLoop(pool, config.botToken, (url, init) => fetch(url, init));
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`API ishga tushdi: ${config.port}`);

// Xabar yuborish worker'i: BROADCAST_BOT_TOKEN va PUBLIC_API_URL bo'lsa ishga tushadi (§28)
if (process.env.BROADCAST_BOT_TOKEN && process.env.PUBLIC_API_URL) {
  startBroadcastWorker(pool, process.env.BROADCAST_BOT_TOKEN, process.env.PUBLIC_API_URL);
  console.log('xabar worker\'i ishga tushdi');
}

// CRM worker: standart o'chiq. Vendor adapterlari tasdiqlanmaguncha NOT_SUPPORTED bo'ladi.
if (process.env.CRM_WORKER === '1') {
  startCrmWorker(pool, getAdapter);
  console.log('CRM worker ishga tushdi');
}
