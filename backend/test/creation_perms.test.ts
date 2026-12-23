// Yaratish ruxsatlari (checkbox'lar): firma/do'kon/mahsulot yaratish, tasdiqlanmagan mahsulotni o'chirish. Tasdiqlangani — faqat SA.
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
const SA_TG = 9830, OWNER_TG = 9831, OTHER_TG = 9832, CUST_TG = 9833, STORE_OWNER_TG = 9834, LIMITED_TG = 9835;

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

async function grantRole(code: string, perms: string[], userTg: number, scope: 'global' | 'company', companyRef: number | null): Promise<void> {
  const role = Number((await pool.query(`INSERT INTO roles (code, name_uz, name_ru, is_system) VALUES ($1, $1, $1, false) RETURNING id`, [code])).rows[0].id);
  await pool.query(`INSERT INTO role_permissions (role_id, permission_id) SELECT $1, p.id FROM permissions p WHERE p.code = ANY($2::text[])`, [role, perms]);
  const uid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [userTg])).rows[0].id);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) VALUES ($1, $2, $3, $4)`, [uid, role, scope, companyRef]);
}

describe('firma: firma yaratish (company.create, global)', () => {
  let newCompany = 0;
  test('ruxsatsiz: 403', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(ownerTok), payload: { name: 'Yangi firma', ownerTelegramId: OWNER_TG, regionId } });
    assert.equal(r.statusCode, 403);
  });
  test('company.create berilgach: pending, egasi — o\'zi (active so\'rovi e\'tiborsiz)', async () => {
    await grantRole('firma_yaratuvchi', ['company.create'], OTHER_TG, 'global', null);
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(otherTok), payload: { name: 'Mening firmam', ownerTelegramId: OWNER_TG, regionId, active: true } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending');
    newCompany = Number(r.json().id);
    const row = (await pool.query('SELECT owner_id FROM companies WHERE id = $1', [newCompany])).rows[0];
    assert.equal(Number(row.owner_id), await uidOf(OTHER_TG));
  });
  test('company.create: ownerTelegramId yuborilmasa ham yaratadi (egasi — o\'zi)', async () => {
    const r = await app.inject({ method: 'POST', url: '/companies', headers: bearer(otherTok), payload: { name: 'Ikkinchi firma', regionId } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending');
  });
});

const uidOf = async (tg: number) => Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [tg])).rows[0].id);

describe('firma: do\'kon yaratish (store.create, firma ichida)', () => {
  test('boshqa firmada ruxsat yo\'q: 403', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${otherCompanyId}/stores`, headers: bearer(ownerTok), payload: { name: 'Begona', regionId } });
    assert.equal(r.statusCode, 403);
  });
  test('store.create berilgach: o\'z firmasida pending do\'kon', async () => {
    await grantRole('dokon_yaratuvchi', ['store.create', 'product.create', 'product.delete'], OWNER_TG, 'company', companyId);
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(ownerTok), payload: { name: 'Yangi do\'kon', regionId, active: true } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending');
  });
});

describe('firma: mahsulot yaratish va o\'chirish', () => {
  let pendingId = 0;
  test('product.create: yangi mahsulot pending — mijozga ko\'rinmaydi', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products`, headers: bearer(ownerTok), payload: { name: 'Fanta 1L', categoryId, sku: 'FANTA-1L' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().approved, false);
    pendingId = Number(r.json().productId);
    const cp = (await pool.query('SELECT approved_by_super_admin FROM company_products WHERE company_id = $1 AND product_id = $2', [companyId, pendingId])).rows[0];
    assert.equal(cp.approved_by_super_admin, false);
  });
  test('super admin tasdiqlaydi: endi approved', async () => {
    const r = await app.inject({ method: 'POST', url: '/admin/company-products', headers: bearer(saToken), payload: { companyId, productId: pendingId } });
    assert.equal(r.statusCode, 200, r.body);
    const cp = (await pool.query('SELECT approved_by_super_admin, is_visible FROM company_products WHERE company_id = $1 AND product_id = $2', [companyId, pendingId])).rows[0];
    assert.equal(cp.approved_by_super_admin, true);
    assert.equal(cp.is_visible, true);
  });
  test('tasdiqlangan mahsulotni firma o\'chira olmaydi (409)', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/companies/${companyId}/products/${pendingId}`, headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 409);
  });
  test('tasdiqlanmagan mahsulot o\'chiriladi', async () => {
    const created = await app.inject({ method: 'POST', url: `/companies/${companyId}/products`, headers: bearer(ownerTok), payload: { name: 'Sprite 1L', categoryId } });
    const id = Number(created.json().productId);
    const r = await app.inject({ method: 'DELETE', url: `/companies/${companyId}/products/${id}`, headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 200, r.body);
    const p = (await pool.query('SELECT status FROM products WHERE id = $1', [id])).rows[0];
    assert.equal(p.status, 'deleted');
  });
  test('boshqa firma mahsulotini o\'chira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'DELETE', url: `/companies/${otherCompanyId}/products/${productId}`, headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 403);
  });
  test('ruxsatsiz (mijoz) mahsulot yarata olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products`, headers: bearer(custTok), payload: { name: 'Hack', categoryId } });
    assert.equal(r.statusCode, 403);
  });
  test('noto\'g\'ri kategoriya: 400', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products`, headers: bearer(ownerTok), payload: { name: 'Xato', categoryId: 999999 } });
    assert.equal(r.statusCode, 400);
  });
});
