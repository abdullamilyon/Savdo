// §38 deploy tayyorligi: konfiguratsiya validatsiyasi, /healthz, skriptlar sintaksisi, Docker/compose regressiyalari.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { validateConfig } from '../src/config.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
const ROOT = new URL('../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, ROOT), 'utf8');
const KEY = randomBytes(32).toString('base64');

test('config: to\'liq muhitda muammo yo\'q', () => {
  assert.deepEqual(validateConfig({ DATABASE_URL: 'postgres://x', TELEGRAM_BOT_TOKEN: 't', TOTP_ENC_KEY: KEY, PORT: '3000' }), []);
});

test('config: yetishmagan sozlamalar birdan ro\'yxatlanadi, qiymatlar chiqmaydi', () => {
  const p = validateConfig({ TOTP_ENC_KEY: 'short' });
  assert.ok(p.some((x) => x.includes('DATABASE_URL')));
  assert.ok(p.some((x) => x.includes('TELEGRAM_BOT_TOKEN')));
  assert.ok(p.some((x) => x.includes('32 bayt')));
  assert.ok(!p.join(' ').includes('short'), 'qiymat xatoda chiqdi');
});

test('config: PORT va CRM_WORKER tekshiriladi', () => {
  const base = { DATABASE_URL: 'x', TELEGRAM_BOT_TOKEN: 't', TOTP_ENC_KEY: KEY };
  assert.ok(validateConfig({ ...base, PORT: '70000' }).some((x) => x.includes('PORT')));
  assert.ok(validateConfig({ ...base, CRM_WORKER: 'yes' }).some((x) => x.includes('CRM_WORKER')));
});

let pool: Pool;
before(async () => {
  process.env.TOTP_ENC_KEY ??= KEY;
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, fileURLToPath(new URL('../../db/migrations', import.meta.url)));
});
after(async () => { await pool.end(); });

test('/healthz: DB bor — 200', async () => {
  const app = buildApp({ pool, botToken: 'x', sessionTtlHours: 1, initDataMaxAgeSec: 300 });
  const r = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { ok: true });
  await app.close();
});

test('/healthz: DB yo\'q — 503, xato tafsiloti chiqmaydi', async () => {
  const broken = { query: async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:5432 secret'); } } as unknown as Pool;
  const app = buildApp({ pool: broken, botToken: 'x', sessionTtlHours: 1, initDataMaxAgeSec: 300 });
  const r = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(r.statusCode, 503);
  assert.ok(!r.body.includes('ECONNREFUSED') && !r.body.includes('10.0.0.5'));
  await app.close();
});

test('skriptlar bash sintaksisi to\'g\'ri', () => {
  for (const f of ['infra/backup.sh', 'infra/restore.sh']) {
    execFileSync('bash', ['-n', fileURLToPath(new URL(f, ROOT))]);
  }
});

test('regressiya: backend runtime da tsx yo\'q (dist/server.js), build bosqichi bor', () => {
  const df = read('backend/Dockerfile');
  const run = df.slice(df.indexOf('AS run'));
  assert.ok(!run.includes('--import tsx'), 'runtime da tsx ishlatilmoqda');
  assert.ok(run.includes('dist/server.js'));
  assert.ok(run.includes('npm ci --omit=dev'));
  assert.ok(df.includes('npm run build'));
});

test('regressiya: migratsiyalar initdb orqali emas (001 ikki marta qo\'llanmasin)', () => {
  assert.ok(!read('infra/docker-compose.yml').includes('docker-entrypoint-initdb.d'));
  assert.ok(!read('infra/docker-compose.prod.yml').includes('docker-entrypoint-initdb.d'));
  assert.ok(read('infra/docker-compose.prod.yml').includes('dist/migrate-cli.js'));
});

test('xavfsizlik: prod da PostgreSQL tashqariga ochiq emas', () => {
  const prod = read('infra/docker-compose.prod.yml');
  const pg = prod.slice(prod.indexOf('  postgres:'), prod.indexOf('  migrate:'));
  assert.ok(!pg.includes('ports:'), 'postgres ports ochiq');
});

test('.env.example da maxfiy kalitlar bo\'sh (qiymat yozilmagan)', () => {
  const env = read('infra/.env.example');
  const secrets = ['POSTGRES_PASSWORD', 'TELEGRAM_BOT_TOKEN', 'WEBHOOK_SECRET', 'BROADCAST_BOT_TOKEN', 'TOTP_ENC_KEY', 'MINIO_USER', 'MINIO_PASSWORD'];
  const values = new Map<string, string>();
  for (const line of env.split('\n')) {
    if (!line.includes('=') || line.startsWith('#')) continue;
    values.set(line.split('=')[0], line.split('=').slice(1).join('=').trim());
  }
  for (const k of secrets) {
    assert.ok(values.has(k), `${k} yo'q`);
    assert.equal(values.get(k), '', `${k} ga qiymat yozilgan`);
  }
});

test('crm-worker: alohida xizmat, profil crm (standart o\'chiq), graceful stop vaqti bor', () => {
  const prod = read('infra/docker-compose.prod.yml');
  const block = prod.slice(prod.indexOf('  crm-worker:'), prod.indexOf('  bot:'));
  assert.ok(block.includes('profiles: ["crm"]'));
  assert.ok(block.includes('dist/crm/worker-main.js'));
  assert.ok(block.includes('stop_grace_period'));
  assert.ok(!block.includes('ports:'));
});
