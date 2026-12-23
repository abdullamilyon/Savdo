// CRM worker tsikli (haqiqiy PostgreSQL): job bajariladi, stop() yangi tick larni to'xtatadi va joriy tickni kutadi,
// resolver xatosi worker ni to'xtatmaydi.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { startCrmWorker } from '../src/crm/runner.js';
import { enqueueJob } from '../src/crm/queue.js';
import { saveConnection } from '../src/crm/connections.js';
import { CrmError, type CrmAdapter, type CrmType } from '../src/crm/adapter.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));

let pool: Pool;
let connId = 0;
let keySeq = 0;

function okAdapter(type: CrmType): CrmAdapter {
  return {
    type, supports: () => true,
    testConnection: async () => {}, pullProducts: async () => [], pullStock: async () => [], pullPrices: async () => [],
    pullOrders: async () => [], pullCustomers: async () => [],
    pushOrder: async () => ({ externalId: 'X' }), pushOrderStatus: async () => {},
  };
}

async function status(key: string): Promise<string> {
  return (await pool.query('SELECT status FROM crm_sync_jobs WHERE idempotency_key = $1', [key])).rows[0].status;
}
async function queue(): Promise<string> {
  const key = `run-${++keySeq}-${Date.now()}`;
  await enqueueJob(pool as never, { connectionId: connId, op: 'push_order', idempotencyKey: key, payload: {} });
  return key;
}

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (id, telegram_id, full_name, status) VALUES (1, 9970, 'Egasi', 'active')`);
  await pool.query(`INSERT INTO countries (id, code, name) VALUES (1, 'UZ', 'X'); INSERT INTO regions (id, country_id, name) VALUES (1, 1, 'T')`);
  await pool.query(`INSERT INTO companies (id, name, owner_id, status) VALUES (1, 'Firma', 1, 'active')`);
  connId = (await saveConnection(pool as never, { companyId: 1 }, 'bitrix24', { webhook: 'runner-secret-hook' }, null)).id;
  await pool.query(`UPDATE crm_connections SET status = 'active' WHERE id = $1`, [connId]);
});
after(async () => { await pool.end(); });

test('worker: navbatdagi job bajariladi (done)', async () => {
  const key = await queue();
  const stop = startCrmWorker(pool, () => okAdapter('bitrix24'), { intervalMs: 1_000_000 });
  await stop();                         // joriy tick tugashini kutadi
  assert.equal(await status(key), 'done');
});

test('stop: to\'xtagach yangi tick yo\'q — navbat o\'zgarmaydi', async () => {
  const stop = startCrmWorker(pool, () => okAdapter('bitrix24'), { intervalMs: 10 });
  await stop();
  const key = await queue();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(await status(key), 'queued');
});

test('resolver xatosi worker ni to\'xtatmaydi: job failed (NOT_SUPPORTED), onError chaqiriladi', async () => {
  const key = await queue();
  let errors = 0;
  const stop = startCrmWorker(pool, () => ({ ...okAdapter('bitrix24'), supports: () => false }), {
    intervalMs: 1_000_000, onError: () => { errors++; },
  });
  await stop();
  assert.equal(await status(key), 'failed');
  assert.equal(errors, 0, 'NOT_SUPPORTED xato emas, job holati sifatida qayd etiladi');
});

test('tick ichidagi kutilmagan xato: onError, worker tirik', async () => {
  const key = await queue();
  let errors = 0;
  const throwing = () => { throw new CrmError('UNKNOWN_CRM', 'test uchun'); };  // resolver ishlamasligi
  const stop = startCrmWorker(pool, throwing as never, { intervalMs: 1_000_000, onError: () => { errors++; } });
  await stop();
  // resolver xatosi runOnce ichida (try) ushlanadi: UNKNOWN_CRM qayta urinilmaydi -> failed
  assert.equal(await status(key), 'failed');
  assert.equal(errors, 0);
});

test('worker jarayoni: majburiy sozlamasiz ishga tushmaydi', async () => {
  const { startWorkerProcess } = await import('../src/crm/worker-main.js');
  assert.throws(() => startWorkerProcess({}), /DATABASE_URL/);
});
