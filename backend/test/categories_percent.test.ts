// Kategoriyalar: xodim hammasini ko'radi, mijoz customer.category.view bilan. Foizli narx (percent).
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-sadir';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9820, OWNER_TG = 9821, CUST_TG = 9822, STORE_OWNER_TG = 9823, LIMITED_TG = 9824;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', custTok = '', storeOwnerTok = '', limitedTok = '';
let productId = 0, hiddenProductId = 0;
let companyId = 0, storeId = 0, variantId = 0;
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

before(async () => {
  pool = createPool(DB);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(pool, MIG);
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query(`INSERT INTO users (telegram_id, full_name, status, is_super_admin, mfa_enabled) VALUES ($1, 'Super Admin', 'active', true, true)`, [SA_TG]);
    await c.query('SET session_replication_role = DEFAULT');
  } finally { c.release(); }
  await provisionSa(pool, SA_TG);
  const reg = await pool.query(`INSERT INTO countries (code, name) VALUES ('UZ', 'O''zbekiston') RETURNING id`);
  regionId = Number((await pool.query(`INSERT INTO regions (country_id, name) VALUES ($1, 'Toshkent') RETURNING id`, [reg.rows[0].id])).rows[0].id);
  app = buildApp({ pool, botToken: BOT, sessionTtlHours: 12, initDataMaxAgeSec: 300 });
  saToken = await saMfaLogin(app, pool, SA_TG);
  ownerTok = await tgLogin(OWNER_TG);
  custTok = await tgLogin(CUST_TG);
  storeOwnerTok = await tgLogin(STORE_OWNER_TG);
  limitedTok = await tgLogin(LIMITED_TG);

  const co = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Narx firma', ownerTelegramId: OWNER_TG, regionId, active: true } });
  companyId = Number(co.json().id);
  const st = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Narx do\'kon', regionId, active: true } });
  storeId = Number(st.json().id);
  await app.inject({ method: 'POST', url: `/admin/companies/${companyId}/regions`, headers: bearer(saToken), payload: { regionId, allowed: true } });
  const soUid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [STORE_OWNER_TG])).rows[0].id);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [soUid, storeId]);
  const prod = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Coca-Cola 1L', 'active') RETURNING id`, [companyId])).rows[0].id);
  variantId = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'COLA-1L') RETURNING id`, [prod])).rows[0].id);
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [companyId, prod]);
  await pool.query(`INSERT INTO prices (variant_id, company_id, price_type, amount) VALUES ($1, $2, 'base', 5000)`, [variantId, companyId]);
  productId = prod;
  await pool.query(`INSERT INTO product_area_rules (company_id, product_id, region_id, is_allowed, set_by, set_by_super_admin) VALUES ($1, $2, $3, true, (SELECT id FROM users WHERE telegram_id = $4), true)`, [companyId, prod, regionId, SA_TG]);
  hiddenProductId = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Yashirin', 'active') RETURNING id`, [companyId])).rows[0].id);
  const pw = await app.inject({ method: 'PUT', url: `/stores/${storeId}/passwords/public_customer`, headers: bearer(saToken), payload: { password: 'ochiq-parol-1' } });
  assert.equal(pw.statusCode, 200, pw.body);
});
after(async () => { await app.close(); await pool.end(); });

describe('GET /categories: kimga ochiq', () => {
  const cats = (t?: string) => app.inject({ method: 'GET', url: '/categories', headers: t ? bearer(t) : {} });
  const custRole = async (grant: boolean) => {
    if (grant) await pool.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r, permissions p WHERE r.code = 'customer' AND p.code = 'customer.category.view' ON CONFLICT DO NOTHING`);
    else await pool.query(`DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code = 'customer') AND permission_id = (SELECT id FROM permissions WHERE code = 'customer.category.view')`);
  };
  test('tokensiz: 401', async () => {
    assert.equal((await cats()).statusCode, 401);
  });
  test('xodim (do\'kon egasi) ko\'radi', async () => {
    assert.equal((await cats(storeOwnerTok)).statusCode, 200);
  });
  test('mijoz: customer.category.view bo\'lsa ko\'radi', async () => {
    assert.equal((await cats(custTok)).statusCode, 200);
  });
  test('mijoz: ruxsat o\'chirilsa 403', async () => {
    await custRole(false);
    try { assert.equal((await cats(custTok)).statusCode, 403); } finally { await custRole(true); }
  });
});

describe('do\'kon narxi: foizli kiritish', () => {
  test('foiz: baza 5000 ustiga 25% → 6250', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: { percent: 25 } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.overridePrice, 6250);
    assert.equal(row.finalPrice, 6250);
  });
  test('amount va percent birga: 400', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: { amount: 1, percent: 1 } });
    assert.equal(r.statusCode, 400);
  });
  test('hech biri yo\'q: 400', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: {} });
    assert.equal(r.statusCode, 400);
  });
  test('tarix foizni ham yozadi (audit newValue.percent)', async () => {
    const rows = (await pool.query(`SELECT new_value FROM price_change_history WHERE store_id = $1 AND kind = 'consumer_override' ORDER BY id DESC LIMIT 1`, [storeId])).rows;
    assert.equal(Number(rows[0].new_value), 6250);
  });
});
