// Rasm ruxsati oqimi (021): firma so'raydi, super admin tasdiqlaydi/rad etadi, tasdiq darhol amal qiladi.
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
const SA_TG = 9790, OWNER_TG = 9791, OTHER_TG = 9792, CUST_TG = 9793, STORE_OWNER_TG = 9794, LIMITED_TG = 9795;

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

describe('rasm ruxsati so\'rovi oqimi', () => {
  let reqId = 0;
  const reqUrl = (cid: number, pid: number) => `/companies/${cid}/products/${pid}/image-permission-requests`;

  test('ruxsatsiz firma rasm qo\'sha olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/a.jpg' } });
    assert.equal(r.statusCode, 403);
  });

  test('firma ruxsat so\'raydi: status pending', async () => {
    const r = await app.inject({ method: 'POST', url: reqUrl(companyId, productId), headers: bearer(ownerTok), payload: { reason: 'Asl rasm kerak' } });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().status, 'pending');
    reqId = Number(r.json().id);
  });

  test('bir xil mahsulot uchun ikkinchi so\'rov rad etiladi (409)', async () => {
    const r = await app.inject({ method: 'POST', url: reqUrl(companyId, productId), headers: bearer(ownerTok), payload: {} });
    assert.equal(r.statusCode, 409);
  });

  test('super admin kutayotgan so\'rovni ko\'radi', async () => {
    const r = await app.inject({ method: 'GET', url: '/admin/image-permission-requests?status=pending', headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    const row = r.json().requests.find((x: { id: number }) => x.id === reqId);
    assert.ok(row, 'so\'rov ro\'yxatda yo\'q');
    assert.equal(row.company_name, 'Katalog firma');
    assert.equal(row.product_name, 'Coca-Cola 1L');
  });

  test('firma o\'z so\'rovlari holatini ko\'radi', async () => {
    const r = await app.inject({ method: 'GET', url: `/companies/${companyId}/image-permission-requests`, headers: bearer(ownerTok) });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().requests[0].status, 'pending');
  });

  test('firma qarorni o\'zi qabul qila olmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/image-permission-requests/${reqId}/decision`, headers: bearer(ownerTok), payload: { approve: true } });
    assert.equal(r.statusCode, 403);
    const list = await app.inject({ method: 'GET', url: '/admin/image-permission-requests', headers: bearer(ownerTok) });
    assert.equal(list.statusCode, 403);
  });

  test('super admin rad etadi: ruxsat berilmaydi, firma qayta so\'rashi mumkin', async () => {
    const r = await app.inject({ method: 'POST', url: `/admin/image-permission-requests/${reqId}/decision`, headers: bearer(saToken), payload: { approve: false } });
    assert.equal(r.statusCode, 200, r.body);
    const cp = (await pool.query('SELECT can_add_images FROM company_products WHERE company_id = $1 AND product_id = $2', [companyId, productId])).rows[0];
    assert.equal(cp.can_add_images, false);
    const again = await app.inject({ method: 'POST', url: reqUrl(companyId, productId), headers: bearer(ownerTok), payload: { reason: 'Qayta' } });
    assert.equal(again.statusCode, 200, again.body);
    reqId = Number(again.json().id);
  });

  test('qaror ikki marta qabul qilinmaydi (409)', async () => {
    await app.inject({ method: 'POST', url: `/admin/image-permission-requests/${reqId}/decision`, headers: bearer(saToken), payload: { approve: true } });
    const r = await app.inject({ method: 'POST', url: `/admin/image-permission-requests/${reqId}/decision`, headers: bearer(saToken), payload: { approve: false } });
    assert.equal(r.statusCode, 409);
  });

  test('tasdiqdan keyin ruxsat darhol amal qiladi: firma rasm qo\'shadi (200)', async () => {
    const r = await app.inject({ method: 'POST', url: `/companies/${companyId}/products/${productId}/images`, headers: bearer(ownerTok), payload: { url: 'https://cdn.example.uz/a.jpg' } });
    assert.equal(r.statusCode, 200, r.body);
  });

  test('ruxsat bor bo\'lsa yangi so\'rov rad etiladi (409)', async () => {
    const r = await app.inject({ method: 'POST', url: reqUrl(companyId, productId), headers: bearer(ownerTok), payload: {} });
    assert.equal(r.statusCode, 409);
  });

  test('biriktirilmagan mahsulot uchun so\'rov yo\'q (404)', async () => {
    const other = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Begona', 'active') RETURNING id`, [otherCompanyId])).rows[0].id);
    const r = await app.inject({ method: 'POST', url: reqUrl(companyId, other), headers: bearer(ownerTok), payload: {} });
    assert.equal(r.statusCode, 404);
  });

  test('boshqa firma nomidan so\'rov yuborilmaydi (403)', async () => {
    const r = await app.inject({ method: 'POST', url: reqUrl(companyId, productId), headers: bearer(otherTok), payload: {} });
    assert.equal(r.statusCode, 403);
  });
});
