// To'lov ob'ektlari izolyatsiyasi (real id lar). Hujum: boshqa do'kon egasi yoki boshqa mijoz A ning to'lovlariga tegadi.
// Talab: A ning to'lovlari va to'lov holati o'zgarmasin, ro'yxat oqmasin. Pozitiv nazoratlar: egalar o'z to'lovida ishlaydi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-payments';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9950, OWNER_A = 9951, OWNER_B = 9952, STORE_OWNER_A = 9953, CUST_A = 9954, CUST_B = 9955;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saTok = '';
const tok: Record<string, string> = {};
const ids = { compA: 0, compB: 0, storeA: 0, storeB: 0, oA: 0, pA: 0 };

function initData(telegramId: number): string {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify({ id: telegramId, first_name: `U${telegramId}` }) });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  params.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(BOT).digest()).update(dcs).digest('hex'));
  return params.toString();
}
async function login(tg: number): Promise<string> {
  const r = await app.inject({ method: 'POST', url: '/auth/telegram', payload: { initData: initData(tg) } });
  assert.equal(r.statusCode, 200, r.body);
  return r.json().token;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const uid = async (tg: number) => Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);
const countPay = async (oid: number) => (await pool.query('SELECT count(*)::int AS n FROM payments WHERE order_id = $1', [oid])).rows[0].n;
const payStatus = async (pid: number) => (await pool.query('SELECT status FROM payments WHERE id = $1', [pid])).rows[0].status;

before(async () => {
  // onlayn to'lov provayderi 'ulangan' bo'lsin: aks holda 503 ownership tekshiruvigacha bormaydi
  process.env.PAYMENT_WEBHOOK_SECRET = 'test-payment-webhook-secret';
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  await pool.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'SA', 'active', true, true)`, [SA_TG]);
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'X') RETURNING id`);
  const regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'T') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saTok = await saMfaLogin(app, pool, SA_TG);
  for (const tg of [OWNER_A, OWNER_B, STORE_OWNER_A, CUST_A, CUST_B]) tok[tg] = await login(tg);

  for (const [owner, key] of [[OWNER_A, 'A'], [OWNER_B, 'B']] as const) {
    const comp = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: owner, name: `Firma ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/approve`, headers: bearer(saTok) });
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: `P-${key}` } });
    const store = (await app.inject({ method: 'POST', url: `/companies/${comp}/stores`, headers: bearer(saTok), payload: { name: `Do'kon ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/stores/${store}/approve`, headers: bearer(saTok) });
    if (key === 'A') { ids.compA = comp; ids.storeA = store; } else { ids.compB = comp; ids.storeB = store; }
  }
  const so = await uid(STORE_OWNER_A);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [so, ids.storeA]);

  // A ning buyurtmasi (total 100) va qisman to'lovi (40): qolgan 60
  const o = await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'accepted', 100) RETURNING id`, [await uid(CUST_A), ids.storeA]);
  ids.oA = Number(o.rows[0].id);
  const p = await pool.query(`INSERT INTO payments (order_id, provider, amount, status) VALUES ($1, 'cash', 40, 'paid') RETURNING id`, [ids.oA]);
  ids.pA = Number(p.rows[0].id);
});
after(async () => { await app.close(); await pool.end(); });

test('hujum: B do\'kon yo\'lida A buyurtmasiga to\'lov qo\'sha olmaydi', async () => {
  const before = await countPay(ids.oA);
  const r = await app.inject({ method: 'POST', url: `/stores/${ids.storeB}/orders/${ids.oA}/payments`, headers: bearer(tok[OWNER_B]), payload: { method: 'cash', amount: 10 } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await countPay(ids.oA), before);
});

test('hujum: B do\'kon yo\'lida A to\'lovini qaytara olmaydi', async () => {
  const before = await payStatus(ids.pA);
  const r = await app.inject({ method: 'POST', url: `/stores/${ids.storeB}/payments/${ids.pA}/refund`, headers: bearer(tok[OWNER_B]), payload: { amount: 10, reason: 'hujum-test' } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await payStatus(ids.pA), before);
});

test('hujum: B do\'kon yo\'lida A buyurtmasi to\'lovlarini o\'qiy olmaydi', async () => {
  const r = await app.inject({ method: 'GET', url: `/stores/${ids.storeB}/orders/${ids.oA}/payments`, headers: bearer(tok[OWNER_B]) });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.ok(!r.body.includes(String(ids.pA)));
});

test('hujum: boshqa mijoz (B) A buyurtmasiga o\'z nomidan to\'lay olmaydi', async () => {
  const before = await countPay(ids.oA);
  const r = await app.inject({ method: 'POST', url: `/me/orders/${ids.oA}/payments`, headers: bearer(tok[CUST_B]), payload: { method: 'online', amount: 10 } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await countPay(ids.oA), before);
});

test('hujum: boshqa mijoz (B) A buyurtmasining to\'lovlarini ko\'ra olmaydi', async () => {
  const r = await app.inject({ method: 'GET', url: `/me/orders/${ids.oA}/payments`, headers: bearer(tok[CUST_B]) });
  assert.ok(!r.body.includes(String(ids.pA)), `A to'lovi oqdi: ${r.statusCode} ${r.body.slice(0, 160)}`);
});

test('pozitiv nazorat: mijoz A o\'z buyurtmasiga onlayn to\'lov boshlaydi', async () => {
  const before = await countPay(ids.oA);
  const r = await app.inject({ method: 'POST', url: `/me/orders/${ids.oA}/payments`, headers: bearer(tok[CUST_A]), payload: { method: 'online' } });
  assert.equal(r.statusCode, 200, r.body.slice(0, 160));
  assert.equal(await countPay(ids.oA), before + 1);
});

test('pozitiv nazorat: mijoz A o\'z buyurtmasi to\'lovlarini ko\'radi', async () => {
  const r = await app.inject({ method: 'GET', url: `/me/orders/${ids.oA}/payments`, headers: bearer(tok[CUST_A]) });
  assert.equal(r.statusCode, 200, r.body.slice(0, 160));
  assert.ok(r.body.includes(String(ids.pA)), 'o\'z to\'lovi ko\'rinmadi');
});

test('pozitiv nazorat: do\'kon egasi A o\'z do\'konida to\'lov qo\'shadi va qaytaradi', async () => {
  const before = await countPay(ids.oA);
  const add = await app.inject({ method: 'POST', url: `/stores/${ids.storeA}/orders/${ids.oA}/payments`, headers: bearer(tok[STORE_OWNER_A]), payload: { method: 'cash', amount: 10 } });
  assert.ok(add.statusCode >= 200 && add.statusCode < 300, `${add.statusCode} ${add.body.slice(0, 160)}`);
  assert.equal(await countPay(ids.oA), before + 1);
  const rf = await app.inject({ method: 'POST', url: `/stores/${ids.storeA}/payments/${ids.pA}/refund`, headers: bearer(tok[STORE_OWNER_A]), payload: { amount: 5, reason: 'pozitiv-nazorat' } });
  assert.ok(rf.statusCode >= 200 && rf.statusCode < 300, `${rf.statusCode} ${rf.body.slice(0, 160)}`);
});
