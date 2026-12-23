// SA do'konga ikki parol beradi (§13.2): iste'molchi paroli bilan narxlar ko'rinadi, kabinet paroli bilan kiriladi.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createPool, type Pool } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { provisionSa, saMfaLogin } from './_sa.js';
import { checkStorePassword } from '../src/passwords.js';

const DB = process.env.TEST_DATABASE_URL ?? '';
if (!DB || !/test/i.test(DB)) throw new Error('TEST_DATABASE_URL kerak va nomida "test" bo\'lishi shart');
process.env.TOTP_ENC_KEY ??= randomBytes(32).toString('base64');
const BOT = 'test-bot-token:AAH-sadir';
const MIG = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const SA_TG = 9810, OWNER_TG = 9811, CUST_TG = 9812, STORE_OWNER_TG = 9813, LIMITED_TG = 9814;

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

const catalogWith = (pw: string) => app.inject({ method: 'POST', url: `/stores/${storeId}/catalog`, headers: bearer(custTok), payload: { password: pw } });

describe('SA do\'konga ikki parol beradi', () => {
  let issued: { publicCustomer: string; privateCabinet: string } = { publicCustomer: '', privateCabinet: '' };

  test('do\'kon egasi parol berolmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/stores/${storeId}/passwords/issue`, headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 403);
  });

  test('SA ikki parol yaratadi: ikkalasi har xil, 12 belgi, no-store', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/stores/${storeId}/passwords/issue`, headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.headers['cache-control'], 'no-store');
    issued = r.json();
    assert.equal(issued.publicCustomer.length, 12);
    assert.equal(issued.privateCabinet.length, 12);
    assert.notEqual(issued.publicCustomer, issued.privateCabinet);
  });

  test('iste\'molchi yangi paroli bilan narxlarni ko\'radi', async () => {
    const r = await catalogWith(issued.publicCustomer);
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(r.json().products.length > 0);
  });

  test('eski parol ishlamaydi', async () => {
    const r = await catalogWith('ochiq-parol-1');
    assert.equal(r.statusCode, 401);
  });

  test('kabinet paroli tekshiriladi', async () => {
    await checkStorePassword(pool, storeId, 'private_cabinet', issued.privateCabinet, null);
  });

  test('DB da ochiq matn yo\'q, faqat hash', async () => {
    const rows = (await pool.query('SELECT password_hash FROM store_access_passwords WHERE store_id = $1', [storeId])).rows;
    for (const x of rows) {
      assert.ok(!String(x.password_hash).includes(issued.publicCustomer));
      assert.ok(!String(x.password_hash).includes(issued.privateCabinet));
    }
  });

  test('parol Telegram navbatiga tushmaydi', async () => {
    const rows = (await pool.query('SELECT text FROM telegram_notifications')).rows as { text: string }[];
    for (const x of rows) {
      assert.ok(!x.text.includes(issued.publicCustomer));
      assert.ok(!x.text.includes(issued.privateCabinet));
    }
  });

  test('do\'kon egasi o\'z reveal\'ini ishlata olmaydi (SA berdi)', async () => {
    const r = await app.inject({ method: 'POST', url: `/stores/${storeId}/password/reveal`, headers: bearer(storeOwnerTok) });
    assert.ok([404, 409].includes(r.statusCode), String(r.statusCode));
  });

  test('faol bo\'lmagan do\'konga parol berilmaydi (409)', async () => {
    const st = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Kutilayotgan', regionId } });
    const r = await app.inject({ method: 'POST', url: `/admin/stores/${st.json().id}/passwords/issue`, headers: bearer(saToken) });
    assert.equal(r.statusCode, 409);
  });
});
