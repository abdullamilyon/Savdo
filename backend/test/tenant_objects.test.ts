// Mavjud ob'ektlarni boshqa tenant yo'li bilan o'zgartirish (izolyatsiya, real id lar).
// Hujum: B egasi o'z firmasi/do'koni yo'lida A ning haqiqiy buyurtma/yetkazish/mahsulot/xodim id larini yuboradi.
// Talab: A ning ma'lumoti O'ZGARMASLIGI. Pozitiv nazorat: A egasi o'sha amalni o'z yo'lida bajara oladi.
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
const BOT = 'test-bot-token:AAH-objects';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9900, OWNER_A = 9901, OWNER_B = 9902, CUSTOMER = 9903, MANAGER_A = 9904, STORE_OWNER_A = 9905;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saTok = '';
const tok: Record<string, string> = {};
const ids = { compA: 0, compB: 0, storeA: 0, storeB: 0, oA: 0, dA: 0, pA: 0, urA: 0 };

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
  for (const tg of [OWNER_A, OWNER_B, CUSTOMER, MANAGER_A, STORE_OWNER_A]) tok[tg] = await login(tg);

  for (const [owner, key] of [[OWNER_A, 'A'], [OWNER_B, 'B']] as const) {
    const comp = (await app.inject({ method: 'POST', url: '/companies', headers: bearer(saTok), payload: { ownerTelegramId: owner, name: `Firma ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/approve`, headers: bearer(saTok) });
    await app.inject({ method: 'POST', url: `/admin/companies/${comp}/subscription`, headers: bearer(saTok), payload: { planCode: 'monthly', days: 30, amount: 0, paymentRef: `O-${key}` } });
    const store = (await app.inject({ method: 'POST', url: `/companies/${comp}/stores`, headers: bearer(saTok), payload: { name: `Do'kon ${key}`, regionId } })).json().id as number;
    await app.inject({ method: 'POST', url: `/admin/stores/${store}/approve`, headers: bearer(saTok) });
    if (key === 'A') { ids.compA = comp; ids.storeA = store; } else { ids.compB = comp; ids.storeB = store; }
  }

  // A ning haqiqiy ob'ektlari (to'g'ridan-to'g'ri DB: buyurtma/yetkazish/mahsulot/xodim)
  const cust = await uid(CUSTOMER);
  const mgr = await uid(MANAGER_A);
  const o = await pool.query(`INSERT INTO orders (user_id, store_id, status, total_amount) VALUES ($1, $2, 'new', 100) RETURNING id`, [cust, ids.storeA]);
  ids.oA = Number(o.rows[0].id);
  const d = await pool.query(`INSERT INTO deliveries (order_id, status) VALUES ($1, 'pending') RETURNING id`, [ids.oA]);
  ids.dA = Number(d.rows[0].id);
  const p = await pool.query(`INSERT INTO products (name) VALUES ('A-mahsulot') RETURNING id`);
  ids.pA = Number(p.rows[0].id);
  // Super Admin tasdiqlagan (visibility route shartiga muvofiq)
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [ids.compA, ids.pA]);
  const ur = await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'manager' RETURNING id`, [mgr, ids.storeA]);
  ids.urA = Number(ur.rows[0].id);
  // do'kon egasi A (store_owner, faqat storeA)
  const so = await uid(STORE_OWNER_A);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [so, ids.storeA]);
});
after(async () => { await app.close(); await pool.end(); });

const orderStatus = async (id: number) => (await pool.query('SELECT status FROM orders WHERE id = $1', [id])).rows[0].status;
const deliveryStatus = async (id: number) => (await pool.query('SELECT status FROM deliveries WHERE id = $1', [id])).rows[0].status;
const visible = async () => (await pool.query('SELECT is_visible FROM company_products WHERE company_id = $1 AND product_id = $2', [ids.compA, ids.pA])).rows[0].is_visible;
const roleRowExists = async () => (await pool.query('SELECT count(*)::int AS n FROM user_roles WHERE id = $1', [ids.urA])).rows[0].n === 1;

test('pozitiv nazorat: A firma egasi o\'z buyurtmasi holatini o\'zgartira oladi', async () => {
  const r = await app.inject({ method: 'POST', url: `/companies/${ids.compA}/orders/${ids.oA}/status`, headers: bearer(tok[OWNER_A]), payload: { status: 'accepted' } });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 160)}`);
  assert.equal(await orderStatus(ids.oA), 'accepted');
});

test('hujum: B firma yo\'lida A buyurtmasi holatini o\'zgartira olmaydi', async () => {
  const before = await orderStatus(ids.oA);
  const r = await app.inject({ method: 'POST', url: `/companies/${ids.compB}/orders/${ids.oA}/status`, headers: bearer(tok[OWNER_B]), payload: { status: 'rejected' } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await orderStatus(ids.oA), before);
});

test('hujum: B do\'kon yo\'lida A buyurtmasi holatini o\'zgartira olmaydi', async () => {
  const before = await orderStatus(ids.oA);
  const r = await app.inject({ method: 'POST', url: `/stores/${ids.storeB}/orders/${ids.oA}/status`, headers: bearer(tok[OWNER_B]), payload: { status: 'rejected' } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await orderStatus(ids.oA), before);
});

test('pozitiv nazorat: A do\'kon yo\'lida yetkazish holatini o\'zgartira oladi (A egasi)', async () => {
  const r = await app.inject({ method: 'POST', url: `/stores/${ids.storeA}/deliveries/${ids.dA}/status`, headers: bearer(tok[STORE_OWNER_A]), payload: { status: 'ready' } });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 160)}`);
  assert.equal(await deliveryStatus(ids.dA), 'ready');
});

test('hujum: B do\'kon yo\'lida A yetkazishini o\'zgartira olmaydi', async () => {
  const before = await deliveryStatus(ids.dA);
  const r = await app.inject({ method: 'POST', url: `/stores/${ids.storeB}/deliveries/${ids.dA}/status`, headers: bearer(tok[OWNER_B]), payload: { status: 'cancelled', reason: 'hujum' } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await deliveryStatus(ids.dA), before);
});

test('pozitiv nazorat: A firma egasi o\'z mahsulotining ko\'rinishini o\'zgartira oladi', async () => {
  const r = await app.inject({ method: 'POST', url: `/companies/${ids.compA}/products/${ids.pA}/visibility`, headers: bearer(tok[OWNER_A]), payload: { visible: false } });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 160)}`);
  assert.equal(await visible(), false);
  await app.inject({ method: 'POST', url: `/companies/${ids.compA}/products/${ids.pA}/visibility`, headers: bearer(tok[OWNER_A]), payload: { visible: true } });
});

test('hujum: B firma yo\'lida A mahsulot ko\'rinishini o\'zgartira olmaydi', async () => {
  const before = await visible();
  const r = await app.inject({ method: 'POST', url: `/companies/${ids.compB}/products/${ids.pA}/visibility`, headers: bearer(tok[OWNER_B]), payload: { visible: false } });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await visible(), before);
});

test('hujum: B firma yo\'lida A do\'konining xodim rolini o\'chira olmaydi', async () => {
  const r = await app.inject({ method: 'DELETE', url: `/companies/${ids.compB}/staff/${ids.urA}`, headers: bearer(tok[OWNER_B]) });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await roleRowExists(), true);
});

test('hujum: B do\'kon yo\'lida A do\'konining xodim rolini o\'chira olmaydi', async () => {
  const r = await app.inject({ method: 'DELETE', url: `/stores/${ids.storeB}/staff/${ids.urA}`, headers: bearer(tok[OWNER_B]) });
  assert.ok([403, 404].includes(r.statusCode), `ruxsat rad etmadi: ${r.statusCode} ${r.body.slice(0, 120)}`);
  assert.equal(await roleRowExists(), true);
});

test('pozitiv nazorat: A do\'kon xodimini o\'chira oladi (rol mavjud bo\'lishi kerak edi)', async () => {
  // xodim rolini tekshirish uchun alohida qator: hujum testlari A rolini o'zgartirmaganini tasdiqladi
  assert.equal(await roleRowExists(), true);
  const r = await app.inject({ method: 'DELETE', url: `/stores/${ids.storeA}/staff/${ids.urA}`, headers: bearer(tok[STORE_OWNER_A]) });
  assert.ok(r.statusCode >= 200 && r.statusCode < 300, `${r.statusCode} ${r.body.slice(0, 160)}`);
  assert.equal(await roleRowExists(), false);
});
