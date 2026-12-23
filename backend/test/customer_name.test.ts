// 020: iste'molchi ruxsatlari (customer roli checkbox'lari) va do'konda mahsulot nomini o'zgartirish.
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
const SA_TG = 9770, OWNER_TG = 9771, CUST_TG = 9772, STORE_OWNER_TG = 9773, LIMITED_TG = 9774;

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

const PW = 'ochiq-parol-1';
const custCatalog = (body: Record<string, unknown> = {}) =>
  app.inject({ method: 'POST', url: `/stores/${storeId}/catalog`, headers: bearer(custTok), payload: { password: PW, ...body } });
const cola = (products: { id: number }[]) => products.find((p) => p.id === productId) as Record<string, any> | undefined;
async function custRole(perm: string, grant: boolean): Promise<void> {
  if (grant) await pool.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r, permissions p WHERE r.code = 'customer' AND p.code = $1 ON CONFLICT DO NOTHING`, [perm]);
  else await pool.query(`DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code = 'customer') AND permission_id = (SELECT id FROM permissions WHERE code = $1)`, [perm]);
}

describe('iste\'molchi katalogi: ruxsatlar', () => {
  test('standart: mahsulot, narx (6000), kategoriya hammasi ko\'rinadi', async () => {
    const r = await custCatalog();
    assert.equal(r.statusCode, 200, r.body);
    const p = cola(r.json().products);
    assert.ok(p, 'mahsulot yo\'q');
    assert.equal(p.hasPrice, true);
    assert.equal(p.fromPrice, 6000);
  });

  test('price.view o\'chirilsa: narxlar yashiriladi, mahsulot qoladi', async () => {
    await custRole('customer.price.view', false);
    try {
      const p = cola((await custCatalog()).json().products);
      assert.ok(p, 'mahsulot yo\'q');
      assert.equal(p.hasPrice, false);
      assert.equal(p.fromPrice, null);
      assert.ok(p.variants.every((v: { price: unknown }) => v.price === null));
    } finally { await custRole('customer.price.view', true); }
  });

  test('catalog.view o\'chirilsa: butun katalog 403', async () => {
    await custRole('customer.catalog.view', false);
    try {
      assert.equal((await custCatalog()).statusCode, 403);
    } finally { await custRole('customer.catalog.view', true); }
  });

  test('search o\'chirilsa: q bilan so\'rov 403, q siz ishlaydi', async () => {
    await custRole('customer.search', false);
    try {
      assert.equal((await custCatalog({ q: 'cola' })).statusCode, 403);
      assert.equal((await custCatalog()).statusCode, 200);
    } finally { await custRole('customer.search', true); }
  });

  test('category.view o\'chirilsa: categoryId yashiriladi va filtr 403', async () => {
    await custRole('customer.category.view', false);
    try {
      assert.equal((await custCatalog({ categoryId: 1 })).statusCode, 403);
      const p = cola((await custCatalog()).json().products);
      assert.equal(p?.categoryId, null);
    } finally { await custRole('customer.category.view', true); }
  });
});

describe('do\'konda mahsulot nomi', () => {
  test('do\'kon egasi nomni o\'zgartiradi: katalog va narxlar ro\'yxatida yangi nom', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/products/${productId}/name`, headers: bearer(storeOwnerTok), payload: { name: 'Kola 1L' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(cola((await custCatalog()).json().products)?.name, 'Kola 1L');
    const list = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices;
    const row = list.find((x: { productId: number }) => x.productId === productId);
    assert.equal(row.productName, 'Kola 1L');
    assert.equal(row.originalName, 'Coca-Cola 1L');
  });

  test('firma katalogidagi asl nom o\'zgarmaydi', async () => {
    const base = (await pool.query('SELECT name FROM products WHERE id = $1', [productId])).rows[0];
    assert.equal(base.name, 'Coca-Cola 1L');
  });

  test('name: null — asl nom tiklanadi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/products/${productId}/name`, headers: bearer(storeOwnerTok), payload: { name: null } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(cola((await custCatalog()).json().products)?.name, 'Coca-Cola 1L');
  });

  test('ruxsatsiz foydalanuvchi nomni o\'zgartira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/products/${productId}/name`, headers: bearer(limitedTok), payload: { name: 'Hack' } });
    assert.equal(r.statusCode, 403);
  });

  test('firmaga ko\'rinmaydigan mahsulot nomi o\'zgarmaydi (404)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/products/${hiddenProductId}/name`, headers: bearer(storeOwnerTok), payload: { name: 'Yolg\'on' } });
    assert.equal(r.statusCode, 404);
  });

  test('nom qisqa bo\'lsa rad etiladi (400)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/products/${productId}/name`, headers: bearer(storeOwnerTok), payload: { name: 'a' } });
    assert.equal(r.statusCode, 400);
  });
});
