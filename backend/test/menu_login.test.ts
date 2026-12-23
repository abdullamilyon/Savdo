// Haqiqiy login -> /me/permissions -> cabinet/js/nav.js buildNav. Rol bo'yicha menyu shu zanjirda tekshiriladi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';
// @ts-expect-error — brauzer moduli, sof JS
import { buildNav } from '../../cabinet/js/nav.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-menu';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9400;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let regionId = 0;

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}
async function tgLogin(telegramId: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(telegramId) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
async function menuFor(token: string): Promise<string[]> {
  const r = await app.inject({ method: 'GET', url: '/me/permissions', headers: bearer(token) });
  assert.equal(r.statusCode, 200, r.body);
  return buildNav(r.json()).map((i: { id: string }) => i.id);
}

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'Super Admin', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Test viloyat') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
});
after(async () => { await app.close(); await pool.end(); });

test('Super Admin: login -> menyu SA bo\'limlari, firma/do\'kon yo\'q', async () => {
  const saTok = await saMfaLogin(app, pool, SA_TG);
  const ids = await menuFor(saTok);
  assert.ok(ids.includes('sa-dashboard') && ids.includes('sa-roles'));
  assert.ok(!ids.some((i: string) => i.startsWith('co-') || i.startsWith('st-')));
});

test('firma egasi: login -> firma menyusi chiqadi (regressiya: obyekt shakli)', async () => {
  const saTok = await saMfaLogin(app, pool, SA_TG);
  const ownerTok = await tgLogin(9401);
  const created = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: 9401, name: 'Menyu Firma', regionId } });
  const companyId = created.json().id as number;
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/approve`, headers: bearer(saTok) });
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'M-1' } });

  const ids = await menuFor(ownerTok);
  assert.ok(ids.includes('co-dashboard'), `co-dashboard yo'q: ${ids.join(',')}`);
  assert.ok(ids.includes('co-approvals'), 'do\'konlar tasdig\'i menyuda yo\'q');
  assert.ok(!ids.some((i: string) => i.startsWith('sa-')));
});

test('do\'kon egasi (store_owner, store scope): st- menyusi chiqadi', async () => {
  const saTok = await saMfaLogin(app, pool, SA_TG);
  const ownerTok = await tgLogin(9402);
  const comp = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: 9402, name: 'Do\'kon firmasi', regionId } })).json().id as number;
  await app.inject({ method: 'POST', url: `/admin/companies/${comp}/approve`, headers: bearer(saTok) });
  await app.inject({ method: 'POST', url: `/admin/companies/${comp}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: 'S-1' } });
  const storeId = (await app.inject({ method: 'POST', url: `/companies/${comp}/stores`, headers: bearer(saTok), payload: { name: 'Baraka', regionId } })).json().id as number;
  await app.inject({ method: 'POST', url: `/admin/stores/${storeId}/approve`, headers: bearer(saTok) });

  const storeTok = await tgLogin(9403);
  const uid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = 9403')).rows[0].id);
  await pool.query(
    `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
     SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`,
    [uid, storeId],
  );
  const ids = await menuFor(storeTok);
  assert.ok(ids.includes('st-dashboard'), `st-dashboard yo'q: ${ids.join(',')}`);
  assert.ok(ids.includes('st-password'), 'do\'kon paroli menyuda yo\'q');
});

test('iste\'molchi: menyu bo\'sh', async () => {
  const custTok = await tgLogin(9404);
  assert.deepEqual(await menuFor(custTok), []);
});
