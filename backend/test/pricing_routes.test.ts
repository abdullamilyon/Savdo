// Narx tizimi API (017): ustama, do'kon qo'lda narxi, tarix, rollar. Mahsulot SQL bilan (boshqa testlar kabi).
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
const SA_TG = 9750, OWNER_TG = 9751, CUST_TG = 9752, STORE_OWNER_TG = 9753;

let pool: Pool;
let app: ReturnType<typeof buildApp>;
let saToken = '', ownerTok = '', custTok = '', storeOwnerTok = '';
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

  const co = await app.inject({ method: 'POST', url: '/companies', headers: bearer(saToken), payload: { name: 'Narx firma', ownerTelegramId: OWNER_TG, regionId, active: true } });
  companyId = Number(co.json().id);
  const st = await app.inject({ method: 'POST', url: `/companies/${companyId}/stores`, headers: bearer(saToken), payload: { name: 'Narx do\'kon', regionId, active: true } });
  storeId = Number(st.json().id);
  const soUid = Number((await pool.query('SELECT id FROM users WHERE telegram_id = $1', [STORE_OWNER_TG])).rows[0].id);
  await pool.query(`INSERT INTO user_roles (user_id, role_id, scope_type, scope_id) SELECT $1, r.id, 'store', $2 FROM roles r WHERE r.code = 'store_owner'`, [soUid, storeId]);
  const prod = Number((await pool.query(`INSERT INTO products (owner_company_id, name, status) VALUES ($1, 'Coca-Cola 1L', 'active') RETURNING id`, [companyId])).rows[0].id);
  variantId = Number((await pool.query(`INSERT INTO product_variants (product_id, sku) VALUES ($1, 'COLA-1L') RETURNING id`, [prod])).rows[0].id);
  await pool.query(`INSERT INTO company_products (company_id, product_id, is_visible, approved_by_super_admin) VALUES ($1, $2, true, true)`, [companyId, prod]);
  await pool.query(`INSERT INTO prices (variant_id, company_id, price_type, amount) VALUES ($1, $2, 'base', 5000)`, [variantId, companyId]);
});
after(async () => { await app.close(); await pool.end(); });

describe('katalog narxi: ustama 20% standart', () => {
  test('do\'konchi narxlar ro\'yxatini ko\'radi: baza 5000, ustama 20%, iste\'molchi 6000', async () => {
    const r = await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) });
    assert.equal(r.statusCode, 200, r.body);
    const row = r.json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.basePrice, 5000);
    assert.equal(row.markupPercent, 20);
    assert.equal(row.consumerPrice, 6000);
    assert.equal(row.finalPrice, 6000);
    assert.equal(row.overridePrice, null);
  });

  test('do\'konchi qo\'lda narx belgilaydi: iste\'molchi 7000 ko\'radi, baza o\'zgarmaydi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: { amount: 7000 } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.finalPrice, 7000);
    const base = (await pool.query(`SELECT amount FROM prices WHERE variant_id = $1 AND price_type = 'base' AND valid_to IS NULL`, [variantId])).rows[0];
    assert.equal(Number(base.amount), 5000);
  });

  test('SA ustamani 15% qiladi: iste\'molchi narxi qayta hisoblanadi, qo\'lda narx saqlanadi', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/markup`, headers: bearer(saToken), payload: { markupPercent: 15 } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.consumerPrice, 5750);
    assert.equal(row.finalPrice, 7000);
  });

  test('chegirma: ustamali narxdan keyin qo\'llanadi (5750 → 10% → 5175)', async () => {
    await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: { amount: null } });
    await pool.query(`INSERT INTO discounts (company_id, product_id, percent, starts_at) SELECT $1, pv.product_id, 10, now() - interval '1 day' FROM product_variants pv WHERE pv.id = $2`, [companyId, variantId]);
    const row = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.discountPercent, 10);
    assert.equal(row.finalPrice, 5175);
    await pool.query(`DELETE FROM discounts WHERE company_id = $1`, [companyId]);
  });

  test('qo\'lda narx bekor qilinadi: ustama bo\'yicha narx qaytadi (5750)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(storeOwnerTok), payload: { amount: null } });
    assert.equal(r.statusCode, 200, r.body);
    const row = (await app.inject({ method: 'GET', url: `/stores/${storeId}/prices`, headers: bearer(storeOwnerTok) })).json().prices.find((p: { variantId: number }) => p.variantId === variantId);
    assert.equal(row.finalPrice, 5750);
    assert.equal(row.overridePrice, null);
  });

  test('tarix: ustama, qo\'lda narx va bekor qilish yozilgan, kim va qachon bilan', async () => {
    const r = await app.inject({ method: 'GET', url: `/admin/price-history?companyId=${companyId}`, headers: bearer(saToken) });
    assert.equal(r.statusCode, 200, r.body);
    const kinds = r.json().history.map((h: { kind: string }) => h.kind);
    for (const k of ['markup', 'consumer_override', 'consumer_override_clear']) assert.ok(kinds.includes(k), k);
    const mk = r.json().history.find((h: { kind: string }) => h.kind === 'markup');
    assert.equal(Number(mk.old_value), 20);
    assert.equal(Number(mk.new_value), 15);
    assert.ok(mk.actor_id, 'kim (actor) yozilishi kerak');
  });

  test('tarix o\'zgartirilmaydi (trigger)', async () => {
    await assert.rejects(pool.query('UPDATE price_change_history SET new_value = 1'));
  });
});

describe('ruxsat va chegara', () => {
  test('mijoz do\'kon narxini o\'zgartira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/${variantId}/price-override`, headers: bearer(custTok), payload: { amount: 1 } });
    assert.equal(r.statusCode, 403);
  });

  test('do\'konchi ustamani o\'zgartira olmaydi (403)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/markup`, headers: bearer(storeOwnerTok), payload: { markupPercent: 0 } });
    assert.equal(r.statusCode, 403);
  });

  test('firma egasi ustamani o\'zgartira olmaydi (403): ustama faqat super admin', async () => {
    const r = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/markup`, headers: bearer(ownerTok), payload: { markupPercent: 0 } });
    assert.equal(r.statusCode, 403);
  });

  test('manfiy yoki 500 dan katta ustama rad etiladi', async () => {
    const neg = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/markup`, headers: bearer(saToken), payload: { markupPercent: -1 } });
    const big = await app.inject({ method: 'PUT', url: `/admin/companies/${companyId}/markup`, headers: bearer(saToken), payload: { markupPercent: 501 } });
    assert.equal(neg.statusCode, 400);
    assert.equal(big.statusCode, 400);
  });

  test('katalogda bo\'lmagan mahsulotga override rad etiladi (404)', async () => {
    const r = await app.inject({ method: 'PUT', url: `/stores/${storeId}/variants/999999/price-override`, headers: bearer(storeOwnerTok), payload: { amount: 1 } });
    assert.equal(r.statusCode, 404);
  });
});
