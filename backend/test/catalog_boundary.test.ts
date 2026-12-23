// Katalog chegarasi: asosiy katalogni faqat Super Admin boshqaradi; firma faqat o'z mahsulotiga narx va rasm belgilaydi.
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
const SA_TG = 9780, OWNER_TG = 9781, OTHER_TG = 9782, CUST_TG = 9783, STORE_OWNER_TG = 9784, LIMITED_TG = 9785;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', otherTok = '', custTok = '', storeOwnerTok = '';
let productId = 0, variantId = 0, otherCompanyId = 0, categoryId = 0;
let companyId = 0;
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
  otherTok = await tgLogin(OTHER_TG);
  custTok = await tgLogin(CUST_TG);

  const co = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Katalog firma', ownerTelegramId: OWNER_TG, regionId, active: true } });
  companyId = Number(co.json().id);
  const oc = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Boshqa firma', ownerTelegramId: OTHER_TG, regionId, active: true } });
  otherCompanyId = Number(oc.json().id);
  productId = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Coca-Cola 1L', 'active') RETURNING id`, [companyId])).rows[0].id);
  variantId = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'COLA-1L') RETURNING id`, [productId])).rows[0].id);
  categoryId = Number((await pool.query(`INSERT INTO categories (name, is_active) VALUES ('Ichimliklar', true) RETURNING id`)).rows[0].id);
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [companyId, productId]);
});
after(async () => { await app.close(); await pool.end(); });

describe('asosiy katalog: faqat Super Admin', () => {
  test('firma yangi mahsulot yarata olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/products', headers: bearer(ownerTok), payload: { name: 'Yangi', categoryId, ownerCompanyId: companyId } });
    assert.equal(r.statusCode, 403);
  });
  test('firma mahsulotga variant qo\'sha olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/products/${productId}/variants`, headers: bearer(ownerTok), payload: { sku: 'X' } });
    assert.equal(r.statusCode, 403);
  });
  test('firma mahsulot nomini tahrirlay olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/products/${productId}`, headers: bearer(ownerTok), payload: { name: 'Hack' } });
    assert.equal(r.statusCode, 403);
  });
  test('firma o\'ziga mahsulot biriktira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(ownerTok), payload: { companyId: otherCompanyId, productId } });
    assert.equal(r.statusCode, 403);
  });
  test('firma kategoriyani tahrirlay olmaydi: nom va holat o\'zgarmaydi', async () => {
    await app.inject({ method: 'PUT', url: `/companies/${companyId}/categories/${categoryId}`, headers: bearer(ownerTok), payload: { visible: false } });
    const row = (await pool.query('SELECT name, is_active FROM categories WHERE id = $1', [categoryId])).rows[0];
    assert.equal(row.name, 'Ichimliklar');
    assert.equal(row.is_active, true);
  });
  test('firma kategoriya ko\'rinishini faqat o\'z uchun o\'zgartiradi (company_category_rules)', async () => {
    const rule = (await pool.query('SELECT is_visible FROM company_category_rules WHERE company_id = $1 AND category_id = $2', [companyId, categoryId])).rows[0];
    assert.equal(rule.is_visible, false);
    const other = await pool.query('SELECT 1 FROM company_category_rules WHERE company_id = $1', [otherCompanyId]);
    assert.equal(other.rowCount, 0);
  });
});

describe('firma: o\'z mahsulotiga narx va rasm', () => {
  test('firma o\'z mahsulotiga narx belgilaydi (200)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${variantId}/price`, headers: bearer(ownerTok), payload: { amount: 5000 } });
    assert.equal(r.statusCode, 200, r.body);
    const p = (await pool.query(`SELECT amount FROM prices WHERE variant_id = $1 AND company_id = $2 AND price_type = 'base' AND valid_to IS NULL`, [variantId, companyId])).rows[0];
    assert.equal(Number(p.amount), 5000);
  });
  test('firma biriktirilmagan mahsulot narxini belgilay olmaydi (404)', async () => {
    const other = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'NOTMINE') RETURNING id`, [productId])).rows[0].id);
    const r = await app.inject({ method: 'POST', url: `/companies/${otherCompanyId}/variants/${other}/price`, headers: bearer(ownerTok), payload: { amount: 1 } });
    assert.ok([403, 404].includes(r.statusCode), String(r.statusCode));
  });
  test('boshqa firma narxini o\'zgartira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/variants/${variantId}/price`, headers: bearer(otherTok), payload: { amount: 1 } });
    assert.equal(r.statusCode, 403);
  });
  test('rasm: SA ruxsat bermaguncha firma rasm qo\'sha olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/cola.jpg' } });
    assert.equal(r.statusCode, 403, r.body);
  });
  test('SA rasm ruxsatini beradi: firma rasm qo\'shadi (200)', async () => {
    const perm = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/products/${productId}/images-permission`, headers: bearer(saToken), payload: { allowed: true } });
    assert.equal(perm.statusCode, 200, perm.body);
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/cola.jpg' } });
    assert.equal(r.statusCode, 200, r.body);
  });
  test('rasm faqat https bo\'lishi shart (400)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/images`, headers: bearer(ownerTok), payload: { url: 'http://x.uz/a.jpg' } });
    assert.equal(r.statusCode, 400);
  });
  test('asosiy mahsulot nomi va variant SKU o\'zgarmagan', async () => {
    const p = (await pool.query('SELECT name FROM products WHERE id = $1', [productId])).rows[0];
    const v = (await pool.query('SELECT sku FROM product_variants WHERE id = $1', [variantId])).rows[0];
    assert.equal(p.name, 'Coca-Cola 1L');
    assert.equal(v.sku, 'COLA-1L');
  });
});
