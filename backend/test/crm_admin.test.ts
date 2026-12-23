// Super Admin CRM API (haqiqiy PostgreSQL + HTTP): SA-only, kredensial javobda yo'q, takliflar, retry, poll.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';
import { recordProductProposal } from '../src/crm/proposals.js';
import { enqueueJob } from '../src/crm/queue.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-crmadmin';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9600;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saTok = '';
let ownerTok = '';
let connId = 0;

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  params.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(BOT).digest()).update(dcs).digest('hex'));
  return params.toString();
}
async function tgLogin(telegramId: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(telegramId) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'SA', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'X') RETURNING id`);
  const regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'T') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saTok = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(9601);
  const comp = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: 9601, name: 'CRM Firma', regionId } })).json().id as number;
  await app.inject({ method: 'POST', url: `/admin/companies/${comp}/approve`, headers: bearer(saTok) });
  await app.inject({ method: 'POST', url: `/admin/companies/${comp}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'C-1' } });
  const ins = await pool.query(
    `INSERT INTO crm_connections (company_id, crm_type, status, credentials_enc) VALUES ($1, 'bitrix24', 'active', $2) RETURNING id`,
    [comp, Buffer.from('SECRET-DO-NOT-LEAK')],
  );
  connId = Number(ins.rows[0].id);
});
after(async () => { await app.close(); await pool.end(); });

test('SA bo\'lmagan foydalanuvchi CRM API ga kira olmaydi', async () => {
  for (const url of ['/admin/crm/connections', '/admin/crm/jobs', '/admin/crm/proposals']) {
    const r = await app.inject({ method: 'GET', url, headers: bearer(ownerTok) });
    assert.ok(r.statusCode === 401 || r.statusCode === 403, `${url}: ${r.statusCode}`);
  }
  const p = await app.inject({ method: 'POST', url: '/admin/crm/poll', headers: bearer(ownerTok) });
  assert.ok(p.statusCode === 401 || p.statusCode === 403);
});

test('SA ulanishlar ro\'yxati: kredensial javobda yo\'q', async () => {
  const r = await app.inject({ method: 'GET', url: '/admin/crm/connections', headers: bearer(saTok) });
  assert.equal(r.statusCode, 200);
  const body = r.body;
  assert.ok(body.includes('"bitrix24"'));
  assert.ok(!body.includes('SECRET-DO-NOT-LEAK'));
  assert.ok(!body.includes('credentials'));
});

test('takliflar: SA tasdiqlaydi, ikkinchi qaror 409', async () => {
  await recordProductProposal(pool, connId, 'EXT-API-1', 'Yangi non', {});
  const list = (await app.inject({ method: 'GET', url: '/admin/crm/proposals', headers: bearer(saTok) })).json().proposals as Array<{ id: number }>;
  const id = list.find((x) => x.id)?.id as number;
  assert.ok(id);
  const ok = await app.inject({ method: 'POST', url: `/admin/crm/proposals/${id}/decide`, headers: bearer(saTok), payload: { approve: true } });
  assert.equal(ok.statusCode, 200, ok.body);
  const again = await app.inject({ method: 'POST', url: `/admin/crm/proposals/${id}/decide`, headers: bearer(saTok), payload: { approve: false } });
  assert.equal(again.statusCode, 409);
});

test('failed job qayta navbatga; ikkinchi retry 404', async () => {
  const j = await enqueueJob(pool, { connectionId: connId, op: 'push_order', idempotencyKey: 'api-retry-1', payload: {} });
  await pool.query(`UPDATE crm_sync_jobs SET status = 'failed', attempts = 6 WHERE id = $1`, [j.id]);
  const r1 = await app.inject({ method: 'POST', url: `/admin/crm/jobs/${j.id}/retry`, headers: bearer(saTok) });
  assert.equal(r1.statusCode, 200, r1.body);
  const st = await pool.query('SELECT status, attempts FROM crm_sync_jobs WHERE id = $1', [j.id]);
  assert.equal(st.rows[0].status, 'queued');
  assert.equal(st.rows[0].attempts, 0);
  const r2 = await app.inject({ method: 'POST', url: `/admin/crm/jobs/${j.id}/retry`, headers: bearer(saTok) });
  assert.equal(r2.statusCode, 404);
});

test('poll: SA qo\'lda ishga tushiradi, takror bucket da 0', async () => {
  const r1 = await app.inject({ method: 'POST', url: '/admin/crm/poll', headers: bearer(saTok) });
  assert.equal(r1.statusCode, 200, r1.body);
  assert.ok(r1.json().created >= 1);
  const r2 = await app.inject({ method: 'POST', url: '/admin/crm/poll', headers: bearer(saTok) });
  assert.equal(r2.json().created, 0);
});
