import { config } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';

const pool = createPool(config.databaseUrl);
const ran = await migrate(pool, config.migrationsDir);
console.log(ran.length ? `qo'llandi: ${ran.join(', ')}` : 'yangi migratsiya yo\'q');
await pool.end();
